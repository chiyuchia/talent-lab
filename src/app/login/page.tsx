import { Suspense } from "react";

import { LoginPage } from "../../views/LoginPage";
import Loading from "../loading";

export default function Page() {
  return <Suspense fallback={<Loading />}><LoginPage /></Suspense>;
}
