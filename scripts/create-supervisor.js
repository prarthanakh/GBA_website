// FILE: scripts/create-supervisor.js
// ROLE: Provisions the first supervisor interactively without storing a plaintext password in configuration.

const readline = require("readline");
const bcrypt = require("bcrypt");
const mongoose = require("mongoose");
const { connectDatabase } = require("../config/db");
const { User } = require("../models/User");
const AuditLog = require("../models/AuditLog");

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function main() {
  await connectDatabase();
  const existingSupervisor = await User.exists({ role: "SUPERVISOR" });
  if (existingSupervisor) throw new Error("A supervisor account already exists. Sign in with it; this bootstrap command runs only once.");

  const prompts = readline.createInterface({ input: process.stdin, output: process.stdout });
  const name = (await prompts.question("Supervisor name: ")).trim();
  const email = (await prompts.question("Supervisor email: ")).trim().toLowerCase();
  prompts.close();
  if (name.length < 2 || name.length > 80 || !EMAIL_RE.test(email) || email.length > 254) {
    throw new Error("Enter a name between 2 and 80 characters and a valid email address.");
  }

  const password = await promptSecret("Password (12–72 characters): ");
  const confirmation = await promptSecret("Confirm password: ");
  if (password !== confirmation) throw new Error("The passwords did not match. Run the command again.");
  if (password.length < 12 || Buffer.byteLength(password, "utf8") > 72) {
    throw new Error("Use a password that is at least 12 characters and no more than 72 bytes.");
  }

  const passwordHash = await bcrypt.hash(password, 12);
  const supervisor = await User.create({ name, email, passwordHash, role: "SUPERVISOR", isActive: true });
  try {
    await AuditLog.create({
      actorId: null,
      actorRole: "SYSTEM",
      action: "SUPERVISOR_BOOTSTRAPPED",
      targetType: "USER",
      targetId: supervisor._id,
      details: { role: "SUPERVISOR", email: supervisor.email }
    });
  } catch (error) {
    console.error("The supervisor account was created, but its audit row could not be saved. Keep the account and review MongoDB connectivity before continuing.");
    throw error;
  }
  console.log(`Supervisor account created for ${supervisor.email}. Sign in at http://localhost:${process.env.PORT || 3000}/login.`);
}

function promptSecret(label) {
  if (!process.stdin.isTTY || typeof process.stdin.setRawMode !== "function") {
    return Promise.reject(new Error("Run npm run create:supervisor in an interactive terminal so the password can be entered without echoing it."));
  }
  return new Promise((resolve, reject) => {
    const input = process.stdin;
    let value = "";
    const finish = (error) => {
      input.removeListener("data", onData);
      input.setRawMode(false);
      input.pause();
      process.stdout.write("\n");
      if (error) reject(error); else resolve(value);
    };
    const onData = chunk => {
      for (const character of String(chunk)) {
        const code = character.charCodeAt(0);
        if (code === 3) return finish(new Error("Cancelled."));
        if (code === 10 || code === 13) return finish();
        if (code === 8 || code === 127) {
          if (value.length) { value = value.slice(0, -1); process.stdout.write("\b \b"); }
        } else if (code >= 32) {
          value += character;
          process.stdout.write("*");
        }
      }
    };
    process.stdout.write(label);
    input.setEncoding("utf8");
    input.setRawMode(true);
    input.resume();
    input.on("data", onData);
  });
}

if (require.main === module) {
  main().catch(error => {
    console.error(`Supervisor bootstrap failed: ${error.message}`);
    process.exitCode = 1;
  }).finally(async () => {
    await mongoose.disconnect().catch(() => {});
  });
}

module.exports = { main, promptSecret };
