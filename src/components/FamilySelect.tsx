"use client";

import { useRouter } from "next/navigation";

export function FamilySelect({ families, current }: { families: { id: number; name: string }[]; current: number }) {
  const router = useRouter();
  return (
    <label style={{ display: "inline-flex", alignItems: "center", gap: 8, color: "var(--muted)" }}>
      <span>Family</span>
      <select className="select" value={current} onChange={(e) => router.push(`/family/${e.target.value}`)}>
        {families.map((f) => (
          <option key={f.id} value={f.id}>
            {f.name}
          </option>
        ))}
      </select>
    </label>
  );
}
