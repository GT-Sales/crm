import { Mailbox } from '../../../../components/mail/mailbox';

export default async function MailPage({ params }: { params: Promise<{ workspace: string }> }) {
  const { workspace } = await params;
  return (
    <>
      <h1 className="sr-only">Mail</h1>
      <Mailbox workspaceSlug={workspace} />
    </>
  );
}
