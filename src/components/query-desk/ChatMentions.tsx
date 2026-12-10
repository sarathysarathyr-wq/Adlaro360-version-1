import { Fragment, useState } from "react";
import { UserRound } from "lucide-react";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { mentionTokens, type MentionMember } from "@/lib/query-features-rules";
import { linkify } from "@/lib/linkify";

export default function ChatMentions({ text, members }: { text: string; members: MentionMember[] }) {
  const [selected, setSelected] = useState<MentionMember | null>(null);
  const tokens = mentionTokens(text, members);
  let cursor = 0;
  const parts = tokens.map((token) => {
    const before = text.slice(cursor, token.start);
    cursor = token.end;
    return (
      <Fragment key={token.start}>
        {linkify(before)}
        <button
          type="button"
          className="qd-mention"
          onClick={(e) => {
            e.stopPropagation();
            setSelected(token.member);
          }}
        >
          @{token.member.username}
        </button>
      </Fragment>
    );
  });
  return (
    <>
      {parts}
      {linkify(text.slice(cursor))}
      <Dialog open={!!selected} onOpenChange={(open) => { if (!open) setSelected(null); }}>
        <DialogContent className="qd-feature-dialog" onClick={(e) => e.stopPropagation()}>
          <DialogTitle className="qd-member-title"><UserRound size={18} /> {selected?.name || selected?.username}</DialogTitle>
          <DialogDescription>
            {selected?.role === "admin"
              ? "MatchQA Administrator"
              : selected?.role === "qc"
                ? "QC Reviewer"
                : "Query Desk team member"}
          </DialogDescription>
        </DialogContent>
      </Dialog>
    </>
  );
}