CREATE TABLE "LessonPlan" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "topic" TEXT NOT NULL,
    "className" TEXT NOT NULL,
    "periodMinutes" INTEGER NOT NULL,
    "selectedDocumentIds" JSONB NOT NULL,
    "sourceChunkIds" JSONB NOT NULL,
    "objectives" JSONB NOT NULL,
    "timedSections" JSONB NOT NULL,
    "teachingPoints" JSONB NOT NULL,
    "examples" JSONB NOT NULL,
    "questionsToAsk" JSONB NOT NULL,
    "homework" JSONB NOT NULL,
    "sourceCoverage" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LessonPlan_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "LessonPlan_userId_updatedAt_idx" ON "LessonPlan"("userId", "updatedAt");

ALTER TABLE "LessonPlan"
ADD CONSTRAINT "LessonPlan_userId_fkey"
FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
