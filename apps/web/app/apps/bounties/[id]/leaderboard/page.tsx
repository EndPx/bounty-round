import { RoundDetail } from "../../../../../components/round-detail";
export default async function Page({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  return <RoundDetail id={(await params).id} view="leaderboard" />;
}
