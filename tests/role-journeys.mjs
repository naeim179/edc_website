import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { randomUUID, createHmac } from "node:crypto";
import { resilienceJourneys } from "./resilience.mjs";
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
async function login(account, engine = browser, options = {}) {
  const context = await engine.newContext({baseURL, ...options});
  await context.addCookies([{name:"app-language", value:"en", url:baseURL}]);
  const page = await context.newPage();
  page.setDefaultTimeout(45000);
  page.on("response", response => {
    const url = new URL(response.url());
    if (url.pathname.startsWith("/auth/v1/") && response.status() >= 400) {
      console.warn("Local auth request failed", response.status());
    }
  });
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
  const fixtureCourse = randomUUID();
  await checked(db.from("courses").insert({id:fixtureCourse,title:"Pending test order",course_type:"group",is_free:false,price:20,is_published:true}));
  await checked(db.from("orders").insert({course_id:fixtureCourse,user_id:candidate.id,amount:20,currency:"USD",
    status:"pending",payment_method:"cliq",source:"manual",subscription_months:1,payment_proof:"fixtures/receipt.png"}));
  const page = await login(root);
  const add = async (email) => {
    await page.fill('input[type="email"]', email);
    await button(page, "Make admin").click();
  };
  await page.goto("/admin/staff", {waitUntil:"networkidle"});
  await add(candidate.email);
  await page.waitForURL("**/admin-security");
  assert.equal((await profile(candidate)).role, "student");
  console.log("Staff mutations require a second factor");
  await page.waitForLoadState("networkidle");
  await button(page, "Link authenticator app").click();
  await page.locator("details summary").click();
  const secret = await page.locator("details code").innerText();
  await page.fill("#admin-mfa-code", totp(secret));
  await page.click('form button[type="submit"]');
  await page.waitForURL("**/admin");
  await page.goto("/admin/staff", {waitUntil:"networkidle"});
  await add(root.email);
  await page.getByText("You can't edit your own account from here").waitFor();
  await add(peer.email);
  await page.getByText("This account is already a super admin").waitFor();
  assert.equal((await profile(peer)).is_super_admin, true);

  await page.locator('section:has(input[type="email"]) input[type="checkbox"]').first().check();
  await add(candidate.email);
  await page.getByText("Admin added", {exact:true}).waitFor();
  const row = page.locator("li").filter({hasText:candidate.email});
  async function openStaffPermissions() {
    // Reopen from persisted state after the other browser visits a new route.
    await page.goto("/admin/staff", {waitUntil:"networkidle"});
    await row.locator('button[aria-expanded="false"]').click();
    await row.locator('button[aria-expanded="true"]').waitFor();
  }
  assert.deepEqual(await profile(candidate), {role:"admin",permissions:["manage_courses"],is_super_admin:false});
  await page.goto("/admin", {waitUntil:"networkidle"});
  await page.getByText(/Including CliQ receipts to review · [1-9]/).waitFor();
  await page.getByRole("link",{name:"View pending orders",exact:true}).click();
  await page.locator("#order-status").waitFor();
  assert.equal(await page.locator("#order-status").inputValue(),"pending");
  await page.goto("/admin", {waitUntil:"networkidle"});
  await page.getByRole("link",{name:"Admin activity",exact:true}).click();
  await page.locator("article").filter({hasText:candidate.id}).filter({hasText:"Granted admin access"}).first().waitFor();
  assert.equal((await checked(db.from("admin_activity").select("actor_id")
    .eq("target_id",candidate.id).eq("operation","grant").single())).actor_id,root.id);
  const staff = await login(candidate);
  await staff.goto("/admin/activity");
  await staff.waitForURL("**/admin");
  assert.equal(await staff.locator('a[href="/admin/activity"],a[href="/admin/orders?status=pending"]').count(),0);
  await staff.locator('main a[href="/admin/courses"]').first().waitFor();
  await staff.goto("/admin/courses");
  await staff.locator("h1").first().waitFor();
  assert.equal(new URL(staff.url()).pathname, "/admin/courses");
  await staff.goto("/admin/staff");
  await staff.waitForURL("**/admin");
  assert.equal(await staff.locator('input[type="email"]').count(), 0);

  await openStaffPermissions();
  const checks = row.locator('input[type="checkbox"]');
  assert.ok(await checks.first().isChecked());
  await checks.first().uncheck();
  await checks.nth(1).check();
  await button(row,"Save permissions").click();
  await row.getByText("Saved", {exact:true}).waitFor();
  assert.deepEqual((await profile(candidate)).permissions, ["manage_students"]);
  await staff.goto("/admin/courses");
  await staff.waitForURL("**/admin");
  await staff.goto("/admin/students");
  await staff.locator("h1").first().waitFor();
  assert.equal(new URL(staff.url()).pathname, "/admin/students");

  await openStaffPermissions();
  assert.ok(await checks.nth(1).isChecked());
  page.once("dialog", dialog => dialog.accept());
  await button(row,"Remove admin role").click();
  await row.waitFor({state:"detached"});
  assert.deepEqual(await profile(candidate), {role:"student",permissions:[],is_super_admin:false});
  await staff.goto("/admin/students");
  await staff.waitForURL(url => !url.pathname.startsWith("/admin"));
  const trail=await checked(db.from("admin_activity").select("operation").eq("actor_id",root.id)
    .eq("target_id",candidate.id).order("occurred_at"));
  assert.deepEqual(trail.map(a=>a.operation),["grant","edit","revoke"]);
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
  const today = new Intl.DateTimeFormat("sv-SE", {timeZone:"Asia/Amman"}).format(new Date());
  await checked(db.from("courses").update({group_day_of_week:new Date(today+"T00:00:00Z").getUTCDay(),
    group_start_time:"09:00",group_end_time:"10:00"}).eq("id",course));
  const quiz = await checked(db.rpc("create_multiple_choice_assignment", {
    p_course_id:course,p_teacher_id:teacher.id,p_target_student_id:null,p_title:"Quick check",
    p_instructions:"One choice",p_due_at:null,p_max_score:10,p_reveal_mode:"after_submit",
    p_questions:[{prompt:"Choose A",options:["A","B","C","D"],correct:0}],
  }));
  const section = randomUUID(), lesson = randomUUID();
  await checked(db.from("sections").insert({id:section,course_id:course,title:"Getting started",order_index:1}));
  await checked(db.from("lessons").insert({id:lesson,section_id:section,title:"First lesson",order_index:1}));
  const learner = await login(student);
  await learner.goto("/",{waitUntil:"networkidle"});
  const resume = learner.locator(".yw-continue a");
  await resume.waitFor();
  assert.equal(await resume.getAttribute("href"),"/courses/"+course+"/lessons/"+lesson);
  const queue = "/teacher/assignment-submissions";
  await learner.goto(queue);
  await learner.waitForURL(url => !url.pathname.startsWith("/teacher"));
  await learner.goto("/teacher/courses/"+course+"/attendance");
  await learner.waitForURL(url=>!url.pathname.startsWith("/teacher"));
  await learner.goto("/assignments/"+quiz,{waitUntil:"networkidle"});
  const answer=learner.locator('input[name="quiz-0"][value="0"]');
  await answer.check();
  await learner.reload({waitUntil:"networkidle"});
  assert.ok(await answer.isChecked());
  assert.deepEqual(await checked(db.from("assignment_submissions").select("id").eq("assignment_id",quiz)),[]);
  await button(learner,"Submit assignment").click();
  await learner.getByText(/Your score 10 ?\/ ?10/).waitFor();
  await learner.getByText("Correct answer",{exact:true}).waitFor();
  assert.equal((await checked(db.from("assignment_submissions").select("attempt_number")
    .eq("assignment_id",quiz).single())).attempt_number,1);
  await learner.goto("/assignments/" + assignment, {waitUntil:"networkidle"});
  await learner.locator("textarea").first().fill("My short paragraph");
  await learner.getByText(/Text and links saved automatically/).waitFor();
  assert.deepEqual(await checked(db.from("assignment_submissions").select("status,attempt_number")
    .eq("assignment_id",assignment).single()),{status:"draft",attempt_number:0});
  await learner.reload({waitUntil:"networkidle"});
  assert.equal(await learner.locator("textarea").first().inputValue(),"My short paragraph");
  learner.once("dialog", dialog => dialog.accept());
  await button(learner, "Submit Assignment").click();
  await learner.getByText("Assignment submitted successfully.", {exact:true}).waitFor();
  const studentSession = learner.context();
  await learner.close();
  console.log("Student submitted once and cannot open the grading queue");

  const reviewer = await login(teacher);
  await reviewer.goto("/teacher", {waitUntil:"networkidle"});
  await reviewer.getByRole("heading",{name:/Awaiting grading · 2/}).waitFor();
  await reviewer.getByRole("link",{name:/Take attendance/}).click();
  await button(reviewer,"Present").click();
  await reviewer.locator('button[aria-pressed="true"]').filter({hasText:"Present"}).waitFor();
  await button(reviewer,"Absent").click();
  await reviewer.locator('button[aria-pressed="true"]').filter({hasText:"Absent"}).waitFor();
  await reviewer.reload({waitUntil:"networkidle"});
  assert.equal(await button(reviewer,"Absent").getAttribute("aria-pressed"),"true");
  assert.deepEqual(await checked(db.from("lesson_attendance").select("present,teacher_id")
    .eq("course_id",course).eq("student_id",student.id)),[{present:false,teacher_id:teacher.id}]);
  await reviewer.goto("/teacher/courses/"+hidden+"/attendance",{waitUntil:"networkidle"});
  assert.equal(await button(reviewer,"Present").count(),0);
  console.log("Saved both student drafts, verified single attempt, teacher dashboard, attendance correction and access");
  await reviewer.goto(queue, {waitUntil: "networkidle"});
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
  await reviewer.goto(queue, {waitUntil: "networkidle"});
  await titles.first().waitFor();
  assert.deepEqual(await titles.allTextContents(), ["Late report"]);
  await reviewer.getByRole("button", {name:/All assignments/}).click();
  assert.deepEqual((await titles.allTextContents()).sort(), ["Draft only","Late report","Quick check","Write a paragraph"]);
  // Read feedback on a new visit in the same session. A development server
  // can refresh the old tab when compiling the teacher's review route.
  const result = await studentSession.newPage();
  await result.goto("/assignments/" + assignment);
  await result.getByText("Good examples", {exact:true}).waitFor();
  const mark = await checked(db.from("assignment_submissions").select("score,status")
    .eq("assignment_id", assignment).eq("student_id",student.id).single());
  assert.deepEqual(mark, {score:87,status:"graded"});
  await reviewer.context().addCookies([{name:"app-language", value:"ar", url:baseURL}]);
  await reviewer.setViewportSize({width:390, height:844});
  await reviewer.goto(queue, {waitUntil: "networkidle"});
  await reviewer.getByRole("button", {name:/بانتظار التصحيح/}).waitFor();
  assert.equal(await reviewer.locator("html").getAttribute("dir"), "rtl");
  assert.ok(await reviewer.locator("article").first().evaluate(element => {
    const rect = element.getBoundingClientRect();
    return rect.left >= 0 && rect.right <= window.innerWidth && element.scrollWidth <= element.clientWidth;
  }), "The Arabic grading queue must fit the mobile viewport");
  console.log("Instructor scope, deadline order, drafts, late work, grading and student feedback verified");
}

async function checkoutJourney() {
  const account = await createAccount("journeybuyer", "student");
  const course = await checked(db.from("courses").insert({
    title:"Checkout fixture", course_type:"group", price:25, currency:"USD",
    is_published:true, is_free:false, registration_open:true, payment_mode:"both",
  }).select("id").single());
  const page = await login(account);
  await page.goto("/checkout/" + course.id, {waitUntil:"networkidle"});
  const paytabs = page.getByRole("button", {name:/PayTabs.*Direct online payment/});
  const cliq = page.getByRole("button", {name:/CliQ.*Manual transfer/});
  await paytabs.click();
  await button(page, "Pay 25.00 USD with PayTabs").waitFor();
  await cliq.click();
  assert.equal(await paytabs.getAttribute("aria-pressed"), "false");
  assert.equal(await cliq.getAttribute("aria-pressed"), "true");
  await button(page, "Continue with CliQ").click();
  await page.waitForURL(url => url.pathname === "/checkout/success" && url.searchParams.get("method") === "cliq");
  const order = await checked(db.from("orders").select("id,amount,payment_method,status")
    .eq("user_id",account.id).eq("course_id",course.id).single());
  assert.deepEqual(order, {id:new URL(page.url()).searchParams.get("order"),amount:25,payment_method:"cliq",status:"pending"});
  assert.deepEqual(await checked(db.from("enrollments").select("id")
    .eq("student_id",account.id).eq("course_id",course.id)), []);
  console.log("Selecting CliQ replaces PayTabs and creates one pending order without granting access");
}

try {
  const failures = [];
  for (const journey of [gradingJourney, staffJourney, checkoutJourney]) {
    console.log("Starting", journey.name);
    try {
      await journey();
    } catch (error) {
      console.error(journey.name, error);
      failures.push(journey.name);
    } finally {
      await Promise.all(browser.contexts().map(context => context.close()));
    }
  }
  assert.deepEqual(failures, []);
} finally {
  await browser.close();
}

await resilienceJourneys({db, checked, createAccount, login, button});
