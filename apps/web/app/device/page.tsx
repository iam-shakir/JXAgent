import DevicePreview from "../../components/DevicePreview";

export const metadata = { title: "Forge device preview" };

/**
 * The Phase 0 shell, unchanged: the device preview is still reachable from the top navigation.
 */
export default function DevicePage() {
  return (
    <main style={{ display: "grid", gap: 24, padding: 24, maxWidth: 1200, margin: "0 auto" }}>
      <header>
        <h1 style={{ marginBottom: 4 }}>Device preview</h1>
        <p style={{ margin: 0, color: "#94a3b8" }}>
          Phase 0 live view: this page is the spike C harness. It needs RUN_CLOUD_API_KEY to start a
          device.
        </p>
      </header>
      <DevicePreview />
    </main>
  );
}
