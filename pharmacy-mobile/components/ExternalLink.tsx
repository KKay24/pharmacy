import { Link } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import React from 'react';
import { Linking, Platform } from 'react-native';
import { API_URL } from '@/api/client';

type ExternalLinkProps = React.ComponentProps<typeof Link>;

function getHostname(value: string | undefined | null): string | null {
  if (!value) return null;
  try {
    return new URL(value).hostname.toLowerCase();
  } catch {
    return null;
  }
}

export function isAllowedExternalUrl(
  value: string,
  blockedHost: string | null = getHostname(API_URL)
): boolean {
  try {
    const url = new URL(value);
    if (!['http:', 'https:', 'tel:', 'mailto:'].includes(url.protocol)) {
      return false;
    }
    if (url.protocol === 'tel:' || url.protocol === 'mailto:') {
      return true;
    }
    const host = url.hostname.toLowerCase();
    // Internal/development hosts and the app's backend host should never open via external links.
    if (/^(localhost|127\.0\.0\.1|0\.0\.0\.0)$/i.test(host)) {
      return false;
    }
    if (blockedHost && host === blockedHost.toLowerCase()) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function ExternalLink(props: ExternalLinkProps) {
  const href = props.href;
  const { onPress, ...linkProps } = props;

  return (
    <Link
      target="_blank"
      {...linkProps}
      href={href}
      onPress={(e) => {
        onPress?.(e);
        if (e.defaultPrevented || typeof href !== 'string') return;

        if (!isAllowedExternalUrl(href)) {
          e.preventDefault();
          return;
        }

        if (Platform.OS !== 'web') {
          e.preventDefault();
          if (href.startsWith('tel:') || href.startsWith('mailto:')) {
            void Linking.openURL(href);
          } else {
            void WebBrowser.openBrowserAsync(href, { showTitle: false });
          }
        }
      }}
    />
  );
}
