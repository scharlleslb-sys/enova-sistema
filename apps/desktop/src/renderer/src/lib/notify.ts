import { notifications } from '@mantine/notifications';
import { errorMessage } from './api';

export const notify = {
  ok: (message: string) => notifications.show({ color: 'enova', title: 'Pronto', message }),
  error: (e: unknown) => notifications.show({ color: 'red', title: 'Não foi possível concluir', message: errorMessage(e), autoClose: 8000 }),
};
