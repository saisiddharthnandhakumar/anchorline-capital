"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense, useEffect, useState } from "react";

/** Anchorline's mark: an anchor drawn as a ledger line meeting a keel. */
export function Mark() {
  return (
    <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true">
      <circle cx="11" cy="4.5" r="2.25" fill="none" stroke="#1d5fbf" strokeWidth="1.6" />
      <path d="M11 6.75V19" stroke="#1d5fbf" strokeWidth="1.6" strokeLinecap="round" />
      <path d="M6.5 10h9" stroke="#1d5fbf" strokeWidth="1.6" strokeLinecap="round" />
      <path d="M3.5 13.5c.6 3.4 3.8 5.5 7.5 5.5s6.9-2.1 7.5-5.5" fill="none" stroke="#1d5fbf" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

const LINKS = [
  { href: "/", label: "Mr Anand", match: (p: string) => p === "/" || p.startsWith("/anand") },
  { href: "/karthik", label: "Karthik", match: (p: string) => p.startsWith("/karthik") },
  { href: "/family/1", label: "Family", match: (p: string) => p.startsWith("/family") },
];

function Nav({ path }: { path: string | null }) {
  return (
    <nav className="nav" aria-label="Views">
      {LINKS.map((l) => (
        <Link key={l.href} href={l.href} aria-current={path && l.match(path) ? "page" : undefined}>
          {l.label}
        </Link>
      ))}
    </nav>
  );
}

function ActiveNav() {
  return <Nav path={usePathname()} />;
}

export function TopBar() {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 4);
    on();
    window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, []);
  return (
    <header className="topbar" data-scrolled={scrolled}>
      <div className="topbar-inner">
        <Link href="/" className="brand" aria-label="Anchorline Capital, summary">
          <Mark />
          <span>
            Anchorline Capital <small>US pilot</small>
          </span>
        </Link>
        <Suspense fallback={<Nav path={null} />}>
          <ActiveNav />
        </Suspense>
        <div className="topbar-meta">
          <span className="meta-long">Paper account · 14–18 Dec 2026</span>
        </div>
      </div>
    </header>
  );
}
