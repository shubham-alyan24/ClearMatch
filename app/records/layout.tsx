import type { Metadata } from "next";

export const metadata: Metadata = { title: "Records · ClearMatch" };

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
