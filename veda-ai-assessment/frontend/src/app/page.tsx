import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/authOptions";
import { getUserAssignments, type PaperSummary } from "@/lib/assignments";
import { WritingDesk } from "@/components/foolscap/WritingDesk";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const session = await getServerSession(authOptions);
  const user = session?.user?.id ? session.user : null;

  let initialPapers: PaperSummary[] | undefined;
  if (user?.id) {
    try {
      initialPapers = await getUserAssignments(user.id);
    } catch (error) {
      console.error("Failed to preload assignments on home page:", error);
    }
  }

  return (
    <WritingDesk
      user={
        user
          ? {
              name: user.name,
              email: user.email,
              image: user.image,
              schoolName: user.schoolName,
              className: (user as { className?: string | null }).className ?? null,
            }
          : null
      }
      initialPapers={initialPapers}
    />
  );
}
