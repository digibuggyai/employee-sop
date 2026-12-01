import { redirect } from "next/navigation";

export default function WfhPlansRedirect() {
  redirect("/admin/wfh-reports");
}
