"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { adminFetch } from "../../lib/api";

export async function retryPayments() {
  const res = await adminFetch("/admin/payments/retry", { method: "POST" });
  revalidatePath("/payments");
  redirect(res.ok ? "/payments?retried=1" : "/payments?failed=1");
}
