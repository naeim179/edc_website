import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { randomUUID, createHmac } from "node:crypto";
import { chromium } from "playwright-core";

const baseURL = "http://127.0.0.1:3000";
assert.equal(process.env.NEXT_PUBLIC_SUPABASE_URL, "http://127.0.0.1:54321");
assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted");
const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY,
  { auth: {autoRefreshToken: false, persistSession: false} });
const password = "Test!" + randomUUID();

async function checked(query) {
  const {data, error} = await query;
  if (error) throw error;
  return data;
}
async function createAccount(name, role, superAdmin = false) {
  const email = name + "@example.test";
  const {user} = await checked(db.auth.admin.createUser({
    email, password, email_confirm: true, user_metadata: {full_name: name, username: name},
  }));
  await checked(db.from("profiles").update({role, is_super_admin: superAdmin})
    .eq("id", user.id).select("id").single());
  return {id: user.id, email};
}
const browser = await chromium.launch({channel:"chrome", headless:true});
async function login(account) {
  const context = await browser.newContext({baseURL});
  await context.addCookies([{name:"app-language", value:"en", url:baseURL}]);
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  await page.goto("/login", {waitUntil: "networkidle"});
  await page.fill("#login-identifier", account.email);
  await page.fill("#login-password", password);
  await page.click('form button[type="submit"]');
  await page.waitForURL(url => url.pathname !== "/login");
  return page;
}

// RFC 6238 for the new local factor only. Do not log enrollment data.
function totp(secret) {
  let bits = "";
  for (const char of secret.replace(/=+$/, "")) {
    const value = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(char);
    assert.ok(value >= 0);
    bits += value.toString(2).padStart(5, "0");
  }
  const key = Buffer.from(bits.match(/.{8}/g).map(b => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const mac = createHmac("sha1", key).update(counter).digest();
  const offset = mac[mac.length - 1] & 15;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1000000).padStart(6, "0");
}

const button = (page, name) => page.getByRole("button", {name, exact:true});
async function profile(account) {
  return checked(db.from("profiles").select("role,permissions,is_super_admin").eq("id", account.id).single());
}

async function staffJourney() {
  const root = await createAccount("journeyroot", "admin", true);
  const peer = await createAccount("journeypeer", "admin", true);
  const candidate = await createAccount("journeystaff", "student");
  const page = await login(root);
  const add = async (email) => {
    await page.fill('input[type="email"]', email);
    await button(page, "Make admin").click();
  };
  await page.goto("/admin/staff");
  await add(candidate.email);
  await page.waitForURL("**/admin-security");
  assert.equal((await profile(candidate)).role, "student");
  console.log("Staff mutations require a second factor");
  await button(page, "Link authenticator app").click();
  await page.locator("details summary").click();
  const secret = await page.locator("details code").innerText();
  await page.fill("#admin-mfa-code", totp(secret));
  await page.click('form button[type="submit"]');
  await page.waitForURL("**/admin");
  await page.goto("/admin/staff");
  await add(root.email);
  await page.getByText("You can't edit your own account from here").waitFor();
  await add(peer.email);
  await page.getByText("This account is already a super admin").waitFor();
  assert.equal((await profile(peer)).is_super_admin, true);

  await page.locator('section:has(input[type="email"]) input[type="checkbox"]').first().check();
  await add(candidate.email);
  const row = page.locator("li").filter({hasText:candidate.email});
  await row.locator("button[aria-expanded]").click();
  assert.deepEqual(await profile(candidate), {role:"admin",permissions:["manage_courses"],is_super_admin:false});
  const staff = await login(candidate);
  await staff.goto("/admin/courses");
  await staff.locator("h1").first().waitFor();
  assert.equal(new URL(staff.url()).pathname, "/admin/courses");
  await staff.goto("/admin/staff");
  await staff.waitForURL("**/admin");
  assert.equal(await staff.locator('input[type="email"]').count(), 0);

  await row.getByRole("checkbox").first().uncheck();
  await row.getByRole("checkbox").nth(1).check();
  await button(row,"Save permissions").click();
  await row.getByText("Saved", {exact:true}).waitFor();
  assert.deepEqual((await profile(candidate)).permissions, ["manage_students"]);
  await staff.goto("/admin/courses");
  await staff.waitForURL("**/admin");
  await staff.goto("/admin/students");
  await staff.locator("h1").first().waitFor();
  assert.equal(new URL(staff.url()).pathname, "/admin/students");

  page.once("dialog", dialog => dialog.accept());
  await button(row,"Remove admin role").click();
  await row.waitFor({state:"detached"});
  assert.deepEqual(await profile(candidate), {role:"student",permissions:[],is_super_admin:false});
  await staff.goto("/admin/students");
  await staff.waitForURL(url => !url.pathname.startsWith("/admin"));
  console.log("Verified super admin, protected accounts, grant, edit, scoped access and revocation");
}

async function gradingJourney() {
  const student = await createAccount("journeystudent", "student");
  const teacher = await createAccount("journeyteacher", "teacher");
  const course = randomUUID(), other = randomUUID(), hidden = randomUUID();
  const assignment = randomUUID(), early = randomUUID(), draft = randomUUID(), privateId = randomUUID();
  await checked(db.from("courses").insert([course, other, hidden].map((id,i) => ({
    id, title:["Writing","Listening","Other teacher"][i], course_type:"group",
    is_free:true, price:0, is_published:true,
  }))));
  await checked(db.from("course_instructors").insert([course,other].map(course_id =>
    ({course_id, teacher_id: teacher.id}))));
  await checked(db.from("enrollments").insert([course,other,hidden].map(course_id =>
    ({course_id, student_id:student.id}))));
  const exercises = [
    [assignment, course, "Write a paragraph", 1],
    [early, other, "Late report", -2],
    [draft, course, "Draft only", 2],
    [privateId, hidden, "Unrelated work", 1],
  ];
  await checked(db.from("assignments").insert(exercises.map(([id,course_id,title,days]) => ({
    id,course_id,title,instructions:"Write your answer.",is_published:true,max_score:100,
    allow_late:true,max_attempts:1,due_at:new Date(Date.now()+days*86400000).toISOString(),
  }))));
  await checked(db.from("assignment_submissions").insert([
    [early,"late"], [draft,"draft"], [privateId,"submitted"],
  ].map(([assignment_id,status]) => ({
    assignment_id, student_id:student.id, status,
    submitted_at:status === "draft" ? null : new Date().toISOString(),
  }))));
  const learner = await login(student);
  const queue = "/teacher/assignment-submissions";
  await learner.goto(queue);
  await learner.waitForURL(url => !url.pathname.startsWith("/teacher"));
  await learner.goto("/assignments/" + assignment);
  await learner.locator("textarea").first().fill("My short paragraph");
  learner.once("dialog", dialog => dialog.accept());
  await button(learner, "Submit Assignment").click();
  await learner.getByText("Assignment submitted successfully.", {exact:true}).waitFor();
  console.log("Student submitted once and cannot open the grading queue");

  const reviewer = await login(teacher);
  await reviewer.goto(queue);
  const titles = reviewer.locator("article h2");
  await titles.first().waitFor();
  assert.deepEqual(await titles.allTextContents(), ["Late report","Write a paragraph"]);
  await reviewer.getByLabel("Filter by course").selectOption(course);
  assert.deepEqual(await titles.allTextContents(), ["Write a paragraph"]);
  await reviewer.getByRole("link", {name:/Start grading/}).click();
  await reviewer.getByText("My short paragraph", {exact:true}).waitFor();
  await reviewer.fill('input[type="number"]', "87");
  await reviewer.locator("textarea").first().fill("Good examples");
  await button(reviewer, "Save Grade").click();
  await reviewer.getByText("No more submissions to grade.").waitFor();
  await reviewer.goto(queue);
  await titles.first().waitFor();
  assert.deepEqual(await titles.allTextContents(), ["Late report"]);
  await reviewer.getByRole("button", {name:/All assignments/}).click();
  assert.deepEqual((await titles.allTextContents()).sort(), ["Draft only","Late report","Write a paragraph"]);
  await learner.reload();
  await learner.getByText("Good examples", {exact:true}).waitFor();
  const mark = await checked(db.from("assignment_submissions").select("score,status")
    .eq("assignment_id", assignment).eq("student_id",student.id).single());
  assert.deepEqual(mark, {score:87,status:"graded"});
  console.log("Instructor scope, deadline order, drafts, late work, grading and student feedback verified");
}

try {
  await gradingJourney();
  await staffJourney();
} finally {
  await browser.close();
}
