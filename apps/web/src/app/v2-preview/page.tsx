import { notFound } from "next/navigation";
import V2Preview from "./preview";

export default function Page() {
  if (process.env.NODE_ENV !== "development" || process.env.IREP_V2_PREVIEW !== "1") notFound();
  return <V2Preview />;
}
