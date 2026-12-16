import { Center, Loader } from '@mantine/core';
import { HashRouter } from 'react-router-dom';
import { useSession } from './lib/session';
import { SetupScreen } from './screens/SetupScreen';
import { LoginScreen } from './screens/LoginScreen';
import { LockScreen } from './screens/LockScreen';
import { ChangePasswordScreen } from './screens/ChangePasswordScreen';
import { Shell } from './Shell';
import { MobileShell } from './mobile/MobileShell';

export function App() {
  const { loading, status, session } = useSession();

  if (loading || !status) {
    return (
      <Center h="100vh">
        <Loader />
      </Center>
    );
  }
  if (status.needsSetup) return <SetupScreen />;
  if (!session) return <LoginScreen />;
  if (session.locked) return <LockScreen />;
  if (session.user.mustChangePassword) return <ChangePasswordScreen forced />;

  return <HashRouter>{window.enovaMobile ? <MobileShell /> : <Shell />}</HashRouter>;
}
