import { redirect } from "next/navigation";
import { getServerSession } from "@/lib/auth/session";
import ProfileClient from "@/components/ProfileClient";

export const dynamic = "force-dynamic";

export default async function ProfilePage() {
  const sessionUser = await getServerSession();
  if (!sessionUser) {
    redirect("/login");
  }
  return <ProfileClient user={sessionUser} />;
}
