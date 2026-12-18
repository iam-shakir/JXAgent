/** @type {import('next').NextConfig} */
const nextConfig = {
  // The @forge/* packages ship TypeScript sources, so Next has to compile them.
  transpilePackages: [
    "@forge/agent-runtime",
    "@forge/agent-spec",
    "@forge/build",
    "@forge/builder",
    "@forge/devices",
    "@forge/tools",
  ],
};

export default nextConfig;

