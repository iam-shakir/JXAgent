import DevicePreview from "../components/DevicePreview";

export default function HomePage() {
  return (
    <main style={{ display: "grid", gap: 24, padding: 24, maxWidth: 1200, margin: "0 auto" }}>
      <header>
        <h1 style={{ marginBottom: 4 }}>Forge</h1>
        <p style={{ margin: 0, color: "#94a3b8" }}>
          Phase 0 preview: this page is the spike C harness. The builder chat and the build log arrive in
          Phase 2.
        </p>
      </header>
      <DevicePreview />
    </main>
  );
}

