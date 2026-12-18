import { eq } from 'drizzle-orm';
import { db } from '../db/client.js';
import { updateReturning } from '../db/returning.js';
import { users } from '../db/schema.js';
import { ApiError } from '../middleware/error.js';
import { toPublicUser } from '../lib/publicUser.js';
import type { UpdateUserInput } from '../schemas/user.schema.js';

export async function getUserById(id: number) {
  const [user] = await db.select().from(users).where(eq(users.id, id)).limit(1);
  if (!user) throw new ApiError(404, 'User not found', 'USER_NOT_FOUND');
  return toPublicUser(user);
}

export async function updateUserById(id: number, input: UpdateUserInput) {
  const { email, ...profile } = input;

  // THE ACCOUNT'S EMAIL IS SHOPIFY'S, AND IT IS NOT EDITABLE HERE.
  //
  // An account is opened only for a shop whose Shopify ID token checks out, and its address is the one Shopify
  // reports for the shop's owner (shopify-account.service.ts). Nothing proves a merchant owns any OTHER address,
  // and accounts are deliberately never linked by email: opening a shop whose owner's address another account
  // already holds is refused (SHOPIFY_LOGIN_EMAIL_TAKEN). So an editable address was a way to lock somebody out —
  // put a stranger's address on your own profile before their shop first opens the app, and that shop could never
  // create its account.
  //
  // The address is therefore read-only. Sending the one the account already has is accepted and changes nothing, so
  // a form that sends the whole profile keeps working. Any other address is refused WITHOUT looking at whether
  // another account holds it: a 409 for "taken" and a 200 for "free" would let a signed-in merchant ask the
  // server which addresses have an account. Nothing is written when the address is refused, whatever else came with it.
  if (email !== undefined) {
    const [current] = await db.select({ email: users.email }).from(users).where(eq(users.id, id)).limit(1);
    if (!current) throw new ApiError(404, 'User not found', 'USER_NOT_FOUND');
    if (current.email.toLowerCase() !== email.toLowerCase()) {
      throw new ApiError(403, 'Your email address comes from your Shopify store, so it cannot be changed here.', 'EMAIL_MANAGED_BY_SHOPIFY');
    }
  }

  // Only the address, and it was the one already on file: there is nothing to write.
  if (Object.keys(profile).length === 0) return getUserById(id);

  const [user] = await updateReturning(users, profile, eq(users.id, id));
  if (!user) throw new ApiError(404, 'User not found', 'USER_NOT_FOUND');
  return toPublicUser(user);
}
