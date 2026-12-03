import { Alert, Platform } from 'react-native';

/** Confirmation dialog for sensitive actions. Alert buttons do not exist on the web build, so it uses window.confirm there. */
export function confirmAction(title: string, message: string, onYes: () => void, yesLabel = 'Confirm') {
  if (Platform.OS === 'web') {
    if (typeof window !== 'undefined' && window.confirm(`${title}\n\n${message}`)) onYes();
    return;
  }
  Alert.alert(title, message, [{ text: 'Cancel', style: 'cancel' }, { text: yesLabel, style: 'destructive', onPress: onYes }]);
}
