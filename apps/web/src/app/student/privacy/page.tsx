import { redirect } from "next/navigation";

export default function StudentPrivacyRedirect() {
  redirect("/student/settings#consent");
}
