-- AlterTable
ALTER TABLE "User" ADD COLUMN     "idle" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "presence" TEXT,
ADD COLUMN     "presenceText" TEXT,
ADD COLUMN     "presenceUntil" TIMESTAMP(3);

