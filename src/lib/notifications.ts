import { t } from '../localization/translate';
import { notifications as mantineNotifications } from '@mantine/notifications';
import { backendConnection, backendUnavailableError } from './backendConnection';

export const notifications = {
  ...mantineNotifications,
  show(options: Parameters<typeof mantineNotifications.show>[0]) {
    const { state, baseUrl } = backendConnection.getSnapshot();
    if (baseUrl && state === 'unreachable' && [
      backendUnavailableError().message,
      'The OpenParrot service could not be reached.',
      'The session could not be refreshed because the server is unreachable.',
    ].includes(String(options.message))) return 'backend-unavailable';
    const unconfirmed = String(options.message).startsWith('The connection failed before this action could be confirmed.');
    return mantineNotifications.show(unconfirmed ? { ...options, id: 'backend-action-unconfirmed', get title() { return t("Action status unconfirmed"); } } : options);
  },
};
