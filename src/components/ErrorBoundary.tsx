import React from 'react';
import { Text, View } from 'react-native';
import { C } from '@/lib/theme';
import { reportError } from '@/lib/monitoring';
import { Btn } from './ui';
import { Logo } from '@/components/Logo';

/** Last line of defence: a screen that crashes shows this instead of a blank white page. */
export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: Error) { void reportError(error, 'render'); }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: C.sidebar, padding: 28, gap: 14 }}>
        <Logo size={90} />
        <Text style={{ color: '#fff', fontSize: 20, fontWeight: '800' }}>Something went wrong</Text>
        <Text style={{ color: C.sidebarText, textAlign: 'center', maxWidth: 340 }}>
          The problem has been reported. Your orders and payments are safe. Tap below to start again.
        </Text>
        <Btn kind="accent" label="Reload the app" icon="refresh" style={{ minWidth: 200 }} onPress={() => this.setState({ failed: false })} />
      </View>
    );
  }
}
