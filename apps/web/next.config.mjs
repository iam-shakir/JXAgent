/** @type {import('next').NextConfig} */
const nextConfig = {
  // The @forge/* packages ship TypeScript sources, so Next has to compile them.
  transpilePackages: ["@forge/devices", "@forge/build"],
};

export default nextConfig;

