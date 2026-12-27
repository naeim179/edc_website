import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";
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
try {
  const root = await createAccount("journeyroot", "admin", true);
  const page = await login(root);
  await page.goto("/admin/staff");
  await page.locator('input[type="email"]').waitFor();
  console.log("Super admin can view the team");
} finally {
  await browser.close();
}
