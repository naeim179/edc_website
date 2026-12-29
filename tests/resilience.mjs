import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { firefox, webkit } from "playwright-core";

// The real server commits the action, but its response never reaches the tab.
async function dropReply(page, pathname, click) {
  let dropped = false;
  const handler = async route => {
    const req = route.request();
    if (dropped || req.method() !== "POST" || !req.headers()["next-action"]) return route.continue();
    const response = await route.fetch({maxRedirects:0});
    assert.ok([200,303].includes(response.status()), "Action must reach the local server");
    dropped = true;
    await route.abort("failed");
  };
  const target = new URL(pathname, "http://127.0.0.1:3000").href;
  await page.route(target, handler);
  try {
    const lost = page.waitForEvent("requestfailed", req => req.url() === target && req.method() === "POST");
    await Promise.all([lost, click()]);
    assert.ok(dropped);
  } finally {
    await page.unroute(target, handler);
  }
}

async function restoreAttachment(db, checked, path, original) {
  const bucket = db.storage.from("assignment-files");
  const dir = await mkdtemp(join(tmpdir(), "course-drill-"));
  try {
    const file = join(dir, "answer.txt");
    const download = async () => Buffer.from(await (await checked(bucket.download(path))).arrayBuffer());
    const bytes = await download();
    assert.deepEqual(bytes, original);
    await writeFile(file, bytes);
    await checked(bucket.remove([path]));
    assert.ok((await bucket.download(path)).error);
    await checked(bucket.upload(path, await readFile(file), {contentType:"text/plain"}));
    assert.deepEqual(await download(), original);
  } finally {
    await rm(dir, {recursive:true,force:true});
  }
}

export async function resilienceJourneys({db, checked, createAccount, login, button}) {
  assert.equal(process.env.NEXT_PUBLIC_SUPABASE_URL, "http://127.0.0.1:54321");
  assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted");
  for (const engine of [firefox, webkit]) {
    const mobile = engine === webkit;
    const name = engine.name();
    console.log("Checking interrupted writes on", name);
    const browser = await engine.launch();
    try {
      const student = await createAccount("recovery" + name, "student");
      const page = await login(student, browser, mobile
        ? {viewport:{width:390,height:844}, isMobile:true, hasTouch:true}
        : {viewport:{width:1366,height:768}});
      const course = randomUUID(), paid = randomUUID(), assignment = randomUUID();
      await checked(db.from("courses").insert([course,paid].map(id => ({
        id, title: "Recovery " + name, course_type:"group", is_free:id===course, price:id===course?0:25,
        currency:"USD",is_published:true,registration_open:true,payment_mode:"both",
      }))));
      await checked(db.from("enrollments").insert({course_id:course,student_id:student.id}));
      await checked(db.from("assignments").insert({id:assignment,course_id:course,title:"Connection exercise",
        instructions:"Attach a text file",is_published:true,max_score:100,max_attempts:1}));
      const task = "/assignments/" + assignment;
      await page.goto(task, {waitUntil:"networkidle"});
      const answer = "My response on " + name;
      const input = page.locator("textarea").first();
      await input.fill(answer);
      const submit = button(page,"Submit Assignment");
      await page.context().setOffline(true);
      try {
        await page.waitForFunction(() => !navigator.onLine);
        await submit.click();
        await page.getByText(/You are offline/).waitFor();
        assert.equal(await input.inputValue(),answer);
        assert.deepEqual(await checked(db.from("assignment_submissions").select("id").eq("assignment_id",assignment)),[]);
      } finally {
        await page.context().setOffline(false);
      }
      await page.waitForFunction(() => navigator.onLine);
      const attachment = Buffer.from("Temporary exercise on " + name);
      await page.locator('input[type="file"]').first().setInputFiles({
        name:"answer.txt", mimeType:"text/plain", buffer:attachment,
      });
      page.once("dialog", dialog => dialog.accept());
      await dropReply(page, task, () => submit.click());
      await submit.waitFor({state:"hidden"});
      const row = await checked(db.from("assignment_submissions").select("status,attempt_number,content_json")
        .eq("student_id",student.id).eq("assignment_id",assignment).single());
      assert.equal(row.status,"submitted");
      assert.equal(row.attempt_number,1);
      assert.equal(row.content_json.text,answer);
      assert.equal(row.content_json.files.length,1);
      await restoreAttachment(db,checked,row.content_json.files[0].path,attachment);
      await page.goto(task, {waitUntil:"networkidle"});
      assert.equal(await submit.count(),0);
      assert.equal(await input.inputValue(),answer);
      console.log(name,"offline answer retained, one submission, attachment restored byte-for-byte");
      const checkout = "/checkout/" + paid;
      await page.goto(checkout, {waitUntil:"networkidle"});
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
      await page.getByRole("button",{name:/CliQ.*Manual transfer/}).click();
      const pay = button(page,"Continue with CliQ");
      await pay.waitFor();
      await dropReply(page, checkout, () => pay.click());
      const resume = page.getByRole("link",{name:"Review CliQ request"});
      await resume.waitFor();
      const order = await checked(db.from("orders").select("id,status,amount")
        .eq("user_id",student.id).eq("course_id",paid).single());
      assert.equal(order.status,"pending");
      assert.equal(order.amount,25);
      await resume.click();
      await page.waitForURL(url => url.pathname === "/checkout/success" && url.searchParams.get("order") === order.id);
      assert.deepEqual(await checked(db.from("enrollments").select("id").eq("student_id",student.id).eq("course_id",paid)),[]);
      console.log(name,"interrupted CliQ response recovered the original unpaid order");
    } finally {
      await browser.close();
    }
  }
}
