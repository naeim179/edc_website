import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { load } from '../load-module.mjs';

const options = { auth: { persistSession: false, autoRefreshToken: false } };

async function checked(query) {
  const { data, error } = await query;
  assert.equal(error, null, error?.message);
  return data;
}

test('Student SDK insert is denied while the checkout action creates a readable order', async context => {
  const url = process.env.TEST_CHECKOUT_SUPABASE_URL;
  const anon = process.env.TEST_CHECKOUT_ANON_KEY;
  const serviceKey = process.env.TEST_CHECKOUT_SERVICE_ROLE_KEY;
  assert.equal(url, 'http://127.0.0.1:54321', 'Checkout requires a disposable local Supabase instance');
  assert.ok(anon && serviceKey && anon !== serviceKey, 'Local checkout test keys are required');
  const admin = createClient(url, serviceKey, options);

  async function studentAccount() {
    const username = 'checkout' + randomUUID().slice(0, 8);
    const credentials = { email: username + '@example.test', password: 'Local!' + randomUUID() };
    const { user } = await checked(admin.auth.admin.createUser({
      ...credentials, email_confirm: true, user_metadata: { username, full_name: username },
    }));
    const client = createClient(url, anon, options);
    context.after(async () => {
      try {
        await checked(client.auth.signOut({ scope: 'local' }));
      } finally {
        await checked(admin.auth.admin.deleteUser(user.id));
      }
    });
    const login = await checked(client.auth.signInWithPassword(credentials));
    assert.equal(login.user.id, user.id);
    const profile = await checked(client.from('profiles').select('role').eq('id', user.id).single());
    assert.equal(profile.role, 'student');
    return { id: user.id, client };
  }

  const { id: studentId, client: student } = await studentAccount();
  const { client: other } = await studentAccount();
  const course = await checked(admin.from('courses').insert({
    title: 'SDK checkout regression', course_type: 'group', is_published: true,
    registration_open: true, is_free: false, price: 25, currency: 'USD', payment_mode: 'both',
  }).select('id').single());
  context.after(async () => {
    await checked(admin.from('courses').delete().eq('id', course.id));
  });

  const expected = {
    user_id: studentId, course_id: course.id, amount: 25, currency: 'USD',
    status: 'pending', subscription_months: 1, payment_method: 'cliq', source: 'manual',
  };
  const direct = await student.from('orders').insert(expected);
  assert.equal(direct.status, 403);
  assert.equal(direct.error?.code, '42501');
  const orders = client => client.from('orders')
    .select('id,user_id,course_id,amount,currency,status,subscription_months,payment_method,source')
    .eq('course_id', course.id);
  assert.deepEqual(await checked(orders(admin)), []);

  // Use the same signed-in student for the server action and the SDK read.
  const service = { createAdminClient: () => admin };
  const { createOrder } = load('app/actions/orders.ts', {
    '@/lib/checkout-recovery-cookie': {}, '@/lib/paytabs-reconciliation': {}, '@/lib/paytabs': {},
    'next/cache': { revalidatePath() {} },
    'next/navigation': { redirect(path) { throw Object.assign(new Error('redirect'), { path }); } },
    '@/lib/supabase/server': { createClient: async () => student },
    '@/lib/supabase/admin': service,
    '@/lib/free-enrollment': load('lib/free-enrollment.ts', { '@/lib/supabase/admin': service }),
  });
  async function checkout() {
    let checkoutPath;
    await assert.rejects(createOrder(course.id, 1, false, 'cliq'), error => {
      checkoutPath = error.path;
      return typeof checkoutPath === 'string';
    });
    return checkoutPath;
  }
  const path = await checkout();
  const order = await checked(orders(student).single());
  assert.deepEqual(order, { id: order.id, ...expected });
  assert.equal(path, `/checkout/success?order=${order.id}&method=cliq`);
  assert.deepEqual(await checked(orders(other)), []);
  assert.equal(await checkout(), path);
  assert.deepEqual(await checked(orders(admin)), [order]);
  assert.deepEqual(await checked(admin.from('enrollments').select('id')
    .eq('course_id', course.id).eq('student_id', studentId)), []);
});
