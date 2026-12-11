import {notFound} from "next/navigation";
import ScreenGallery from "../screen-design";
import "../portal.css";
export default function Page(){if(process.env.NODE_ENV!=="development"||process.env.IREP_V2_PREVIEW!=="1")notFound();return <ScreenGallery/>;}
