/**
 * The words on the sign-in and sign-up screens. Edit this ONE file to change them: it is kept apart from the screens
 * so your wording survives app updates (just keep this file when you copy new files over).
 * `icon` names come from https://icons.expo.fyi (Ionicons). Keep the headline under about 45 characters.
 */
export const AUTH_HEADLINE = 'Taste and see that the Lord is good.';

export const AUTH_PERKS: { icon: 'heart' | 'notifications' | 'people' | 'location' | 'cafe' | 'flash' | 'book'; text: string }[] = [
  { icon: 'heart', text: 'Every meal served with love, grace and a smile' },
  { icon: 'notifications', text: 'We will tell you the moment your order is ready' },
  { icon: 'people', text: 'A place to gather, share and be encouraged' },
  { icon: 'location', text: 'Naalya, Gayaza and Jinja: welcome at every table' },
];

export const SIGNIN = { title: 'Welcome back, friend', subtitle: 'It is good to see you again.' };
export const SIGNUP = { title: 'Join our table', subtitle: 'Order ahead, and we will tell you when it is ready.' };

/** Web address of your privacy policy (see docs/PRIVACY_POLICY_TEMPLATE.md). Leave empty until it is published: the links stay hidden. */
export const PRIVACY_URL = '';
