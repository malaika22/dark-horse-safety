const { PrismaClient } = require("@prisma/client");
const bcrypt = require("bcrypt");

async function main() {
  const email = process.env.UPSERT_ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.UPSERT_ADMIN_PASSWORD;
  if (!email || !password) {
    console.error("Set UPSERT_ADMIN_EMAIL and UPSERT_ADMIN_PASSWORD first. Nothing was changed.");
    process.exit(1);
  }
  const prisma = new PrismaClient();
  const passwordHash = await bcrypt.hash(password, 12);

  const user = await prisma.user.upsert({
    where: { email },
    update: {
      passwordHash,
      status: "ACTIVE",
      role: "ADMIN",
      failedLoginAttempts: 0,
      lockedUntil: null,
    },
    create: {
      email,
      passwordHash,
      status: "ACTIVE",
      role: "ADMIN",
    },
    select: {
      id: true,
      role: true,
      status: true,
    },
  });

  console.log(JSON.stringify(user, null, 2));
  await prisma.$disconnect();
}

main().catch(async (e) => {
  console.error(e);
  process.exit(1);
});
