import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/authOptions";
import { WritingDesk } from "@/components/foolscap/WritingDesk";

export default async function HomePage() {
  const session = await getServerSession(authOptions);
  const user = session?.user?.id ? session.user : null;
  return <WritingDesk user={user ? { name: user.name, email: user.email, image: user.image } : null} />;
}
