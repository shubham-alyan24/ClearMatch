"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { BookOpen, Database, Inbox, LayoutDashboard, ScanLine } from "lucide-react";
import { cn } from "@/lib/utils";
import { WorkspaceChip } from "./workspace-chip";

const NAV = [
  { href: "/", label: "Dashboard", icon: LayoutDashboard },
  { href: "/process", label: "Process invoice", icon: ScanLine },
  { href: "/review", label: "Review queue", icon: Inbox },
  { href: "/records", label: "Records", icon: Database },
  { href: "/how-it-works", label: "How it works", icon: BookOpen },
];

export function AppSidebar() {
  const pathname = usePathname();
  return (
    <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col border-r bg-sidebar px-3 py-5 md:flex">
      <Link href="/" className="mb-7 flex items-center gap-2.5 px-2">
        <span className="grid size-8 place-items-center rounded-lg bg-primary text-sm font-bold text-primary-foreground">CM</span>
        <span>
          <span className="block text-[15px] leading-tight font-semibold">ClearMatch</span>
          <span className="block text-[11px] leading-tight text-muted-foreground">AP invoice decisions</span>
        </span>
      </Link>
      <nav className="flex flex-col gap-0.5">
        {NAV.map(({ href, label, icon: Icon }) => {
          const active = href === "/" ? pathname === "/" : pathname.startsWith(href) || (href === "/" && pathname.startsWith("/runs"));
          return (
            <Link
              key={href}
              href={href}
              className={cn(
                "flex items-center gap-2.5 rounded-md px-2.5 py-2 text-sm transition-colors",
                active ? "bg-primary/10 font-medium text-primary" : "text-muted-foreground hover:bg-muted hover:text-foreground",
              )}
            >
              <Icon className="size-4" />
              {label}
            </Link>
          );
        })}
      </nav>
      <div className="mt-auto space-y-2">
        <WorkspaceChip />
        <div className="rounded-lg border bg-background p-3 text-[11.5px] leading-relaxed text-muted-foreground">
          <div className="mb-1 font-medium text-foreground">Kestrel Living Pvt Ltd</div>
          Demo buyer · GSTIN 29AAJCK4821M1Z1 · Bengaluru
          <div className="mt-2 border-t pt-2">AI reads · rules decide · people own exceptions</div>
        </div>
      </div>
    </aside>
  );
}

export function MobileNav() {
  const pathname = usePathname();
  return (
    <nav className="flex gap-1 overflow-x-auto border-b bg-sidebar px-3 py-2 md:hidden">
      {NAV.map(({ href, label }) => (
        <Link key={href} href={href} className={cn("rounded-md px-2.5 py-1.5 text-xs whitespace-nowrap", (href === "/" ? pathname === "/" : pathname.startsWith(href)) ? "bg-primary/10 text-primary" : "text-muted-foreground")}>
          {label}
        </Link>
      ))}
    </nav>
  );
}
