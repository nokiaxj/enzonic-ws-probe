
import os from "node:os";
import { spawnSync } from "node:child_process";

console.log("=== Enzonic Xray environment check ===");
console.log("Platform:", process.platform);
console.log("Architecture:", process.arch);
console.log("OS architecture:", os.arch());
console.log("OS release:", os.release());
console.log("Node.js:", process.version);
console.log("Working directory:", process.cwd());

for (const command of ["uname", "sh", "unzip", "curl"]) {
  const result = spawnSync("sh", ["-c", `command -v ${command}`], {
    encoding: "utf8",
    timeout: 5000
  });

  console.log(`${command}:`, result.stdout?.trim() || "not found");
  if (result.error) {
    console.log("Error:", result.error.message);
  }
}

console.log("=== Check completed ===");
await import("./server.js");
