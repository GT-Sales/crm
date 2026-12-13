import { AuthFrame } from '../../components/auth-frame';
import { JoinFlow } from '../../components/join-flow';

export const metadata = { title: 'Create your staff account' };

export default function JoinPage() {
  return (
    <AuthFrame>
      <JoinFlow />
    </AuthFrame>
  );
}
