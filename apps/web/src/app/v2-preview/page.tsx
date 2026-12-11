import { notFound } from "next/navigation";
import V2Preview from "./preview";
import "./portal.css";

export default function Page() {
  if (process.env.NODE_ENV !== "development" || process.env.IREP_V2_PREVIEW !== "1") notFound();
  return <div className="irep-v2"><V2Preview /></div>;
}
