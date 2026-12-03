import React from 'react';
import { Image } from 'react-native';

const LIGHT = require('../../assets/logo-light.png');   // brown on white, for light backgrounds
const DARK = require('../../assets/logo-dark.png');     // white and tan on brown, for the sidebar and sign-in panel

/** The Breen Cafe emblem. `tone` is the background it sits on. */
export function Logo({ size = 40, tone = 'dark' }: { size?: number; tone?: 'light' | 'dark' }) {
  return <Image source={tone === 'dark' ? DARK : LIGHT} style={{ width: size, height: size }} resizeMode="contain" accessibilityLabel="Breen Cafe logo" />;
}
