#!/usr/bin/env node
import process from "node:process";

// Principle 10: Fast-path version check (< 15ms) before loading command modules
const VERSION = "0.1.0";
const args = process.argv.slice(2);
if (args.length === 1 && (args[0] === "-v" || args[0] === "-V" || args[0] === "--version")) {
  process.stdout.write(`${VERSION}\n`);
  process.exit(0);
}

const { main } = await import("../lib/cli.js");
await main();
