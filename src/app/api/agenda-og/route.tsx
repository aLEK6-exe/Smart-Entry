import { ImageResponse } from "next/og";
import { agendaBrand } from "@/lib/agenda-brand";

export function GET(): ImageResponse {
  const brand = agendaBrand();
  return new ImageResponse(
    (
      <div style={{ display: "flex", width: "100%", height: "100%", background: "#101018", padding: 56 }}>
        <div style={{
          display: "flex",
          alignItems: "center",
          width: "100%",
          padding: 56,
          borderLeft: `20px solid ${brand.primary}`,
          borderBottom: `20px solid ${brand.secondary}`,
          color: "white",
          fontSize: brand.name.length > 34 ? 62 : 94,
          fontWeight: 700,
          overflowWrap: "break-word",
        }}>
          {brand.name}
        </div>
      </div>
    ),
    { width: 1200, height: 630, headers: { "cache-control": "public, max-age=300" } },
  );
}
