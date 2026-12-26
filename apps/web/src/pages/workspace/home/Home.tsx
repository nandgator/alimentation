import { useWorkspace } from "../context.tsx";
import { AdminHome } from "./AdminHome.tsx";
import { ConsumerHome } from "./ConsumerHome.tsx";
import { CookHome } from "./CookHome.tsx";

/**
 * `/w/:slug`: each role's own Home (D5). The admin's is the kitchen at a glance, the consumer's is their bill and
 * their next meals, the cook's the days ahead to plan for and the month in figures.
 */
export function Home() {
  const ws = useWorkspace();
  if (ws.role === "admin") return <AdminHome />;
  if (ws.role === "consumer") return <ConsumerHome />;
  return <CookHome />;
}
