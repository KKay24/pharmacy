import React, { useState } from 'react';
import { StyleSheet, Pressable, Alert, ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Text, View } from '@/components/Themed';
import { useAuth } from '@/context/AuthContext';
import {
  LogOut,
  ShieldCheck,
  Mail,
  LogIn,
  Package,
  FileText,
  Heart,
  Phone,
  Info,
  Layers,
  ChevronRight,
} from 'lucide-react-native';
import { router } from 'expo-router';
import { useColorScheme } from '@/components/useColorScheme';
import Colors from '@/constants/Colors';
import { layout } from '@/constants/theme';
import { Badge } from '@/components/ui/Badge';
import { BrandLogo } from '@/components/ui/BrandLogo';
import { isApiConfigured } from '@/api/client';
import {
  DEBUG_TAP_THRESHOLD,
  canViewDeveloperInfo,
  canViewStaffWorkspace,
  formatRoleBadgeLabel,
  shouldRevealDeveloperInfo,
} from '@/utils/accountAccess';

export default function ProfileScreen() {
  const { user, logout } = useAuth();
  const colorScheme = useColorScheme() ?? 'light';
  const theme = Colors[colorScheme];

  const [debugTapCount, setDebugTapCount] = useState(0);
  const [signingOut, setSigningOut] = useState(false);

  const isStaffWorkspaceVisible = canViewStaffWorkspace(user);
  const isAdminAccount = canViewDeveloperInfo(user);
  const showDeveloperInfo = shouldRevealDeveloperInfo(user, debugTapCount);

  const handleVersionTap = () => {
    if (!isAdminAccount) return;
    setDebugTapCount((prev) => {
      if (prev >= DEBUG_TAP_THRESHOLD) {
        return 0;
      }
      return prev + 1;
    });
  };

  const handleLogout = () => {
    if (signingOut) return;
    Alert.alert(
      'Sign Out',
      'You will be signed out of MediQuick on this device and will need to sign in again to access staff tools.',
      [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Sign Out',
        onPress: async () => {
          if (signingOut) return;
          setSigningOut(true);
          setDebugTapCount(0);
          try {
            await logout();
            router.replace('/(tabs)');
          } finally {
            setSigningOut(false);
          }
        },
        style: 'destructive',
      },
      ]
    );
  };

  return (
    <SafeAreaView
      style={[styles.safeArea, { backgroundColor: theme.surface }]}
      edges={['top']}
    >
      {/* Solid Top Header — prevents scrolled cards from colliding with system status bar icons */}
      <View
        style={[
          styles.topHeader,
          { backgroundColor: theme.surface, borderBottomColor: theme.border },
        ]}
      >
        <Text style={[styles.topHeaderTitle, { color: theme.text }]}>Account</Text>
      </View>

      <ScrollView
        style={[styles.container, { backgroundColor: theme.background }]}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {/* Header Profile Card */}
        <View
          style={[
            styles.headerCard,
            { backgroundColor: theme.surface, borderColor: theme.border },
          ]}
        >
          <View style={styles.headerRow}>
            <View
              style={[
                styles.avatar,
                {
                  backgroundColor: user ? theme.primarySoft : '#ffffff',
                  borderColor: theme.primary,
                  overflow: 'hidden',
                },
              ]}
            >
              {user ? (
                <Text style={[styles.avatarText, { color: theme.primary }]}>
                  {user.username.charAt(0).toUpperCase()}
                </Text>
              ) : (
                <BrandLogo size="icon" width={52} height={52} />
              )}
            </View>
            <View style={styles.userCopy}>
              <Text style={[styles.username, { color: theme.text }]}>
                {user ? user.username : 'Guest Customer'}
              </Text>
              {user ? (
                <View style={styles.badgeRow}>
                  <Badge
                    label={formatRoleBadgeLabel(user.role)}
                    variant="primary"
                    icon={<ShieldCheck size={12} color={theme.primary} />}
                  />
                </View>
              ) : (
                <Text style={[styles.guestSubtitle, { color: theme.mutedText }]}>
                  Sign in to access your account or staff workspace
                </Text>
              )}
            </View>
          </View>

          {user?.email ? (
            <View style={[styles.emailRow, { borderTopColor: theme.borderLight }]}>
              <Mail size={16} color={theme.mutedText} />
              <Text style={[styles.emailText, { color: theme.textSecondary }]}>
                {user.email}
              </Text>
            </View>
          ) : null}

          {!user ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Sign In"
              style={({ pressed }) => [
                styles.signInBtn,
                { backgroundColor: theme.primary, opacity: pressed ? 0.85 : 1 },
              ]}
              onPress={() => router.push('/(auth)/login')}
            >
              <LogIn size={18} color="#ffffff" />
              <Text style={styles.signInBtnText}>Sign In</Text>
            </Pressable>
          ) : null}
        </View>

        {/* Customer Quick Links */}
        <View
          style={[
            styles.section,
            { backgroundColor: theme.surface, borderColor: theme.border },
          ]}
        >
          <Text style={[styles.sectionHeading, { color: theme.mutedText }]}>
            CUSTOMER SERVICES
          </Text>

          <Pressable
            accessibilityRole="button"
            style={({ pressed }) => [styles.menuItem, pressed && styles.itemPressed]}
            onPress={() => router.push('/track-order')}
          >
            <View style={[styles.menuIconWrap, { backgroundColor: theme.infoSoft }]}>
              <Package size={18} color={theme.info} />
            </View>
            <View style={styles.menuCopy}>
              <Text style={[styles.menuTitle, { color: theme.text }]}>Track Order</Text>
              <Text style={[styles.menuSub, { color: theme.mutedText }]}>
                Check status with order & phone number
              </Text>
            </View>
            <ChevronRight size={18} color={theme.mutedText} />
          </Pressable>

          <Pressable
            accessibilityRole="button"
            style={({ pressed }) => [styles.menuItem, pressed && styles.itemPressed]}
            onPress={() => router.push('/prescription-upload')}
          >
            <View style={[styles.menuIconWrap, { backgroundColor: theme.primarySoft }]}>
              <FileText size={18} color={theme.primary} />
            </View>
            <View style={styles.menuCopy}>
              <Text style={[styles.menuTitle, { color: theme.text }]}>
                Prescription Upload & Track
              </Text>
              <Text style={[styles.menuSub, { color: theme.mutedText }]}>
                Upload doctor scripts for pharmacy review
              </Text>
            </View>
            <ChevronRight size={18} color={theme.mutedText} />
          </Pressable>

          <Pressable
            accessibilityRole="button"
            style={({ pressed }) => [styles.menuItem, pressed && styles.itemPressed]}
            onPress={() => router.push('/health-wellness')}
          >
            <View style={[styles.menuIconWrap, { backgroundColor: theme.accentSoft }]}>
              <Heart size={18} color={theme.accent} />
            </View>
            <View style={styles.menuCopy}>
              <Text style={[styles.menuTitle, { color: theme.text }]}>
                Health & Wellness Guide
              </Text>
              <Text style={[styles.menuSub, { color: theme.mutedText }]}>
                Nutrition, OTC guidance & wellness tips
              </Text>
            </View>
            <ChevronRight size={18} color={theme.mutedText} />
          </Pressable>

          <Pressable
            accessibilityRole="button"
            style={({ pressed }) => [styles.menuItem, pressed && styles.itemPressed]}
            onPress={() => router.push('/contact')}
          >
            <View style={[styles.menuIconWrap, { backgroundColor: theme.successSoft }]}>
              <Phone size={18} color={theme.success} />
            </View>
            <View style={styles.menuCopy}>
              <Text style={[styles.menuTitle, { color: theme.text }]}>
                Contact Pharmacy & Support
              </Text>
              <Text style={[styles.menuSub, { color: theme.mutedText }]}>
                Send inquiry, phone & store location
              </Text>
            </View>
            <ChevronRight size={18} color={theme.mutedText} />
          </Pressable>

          <Pressable
            accessibilityRole="button"
            style={({ pressed }) => [styles.menuItem, pressed && styles.itemPressed]}
            onPress={() => router.push('/about')}
          >
            <View style={[styles.menuIconWrap, { backgroundColor: theme.surfaceMuted }]}>
              <Info size={18} color={theme.textSecondary} />
            </View>
            <View style={styles.menuCopy}>
              <Text style={[styles.menuTitle, { color: theme.text }]}>
                About MediQuick
              </Text>
              <Text style={[styles.menuSub, { color: theme.mutedText }]}>
                Hours, licensed premises & pharmacy info
              </Text>
            </View>
            <ChevronRight size={18} color={theme.mutedText} />
          </Pressable>
        </View>

        {/* Staff Operations Shortcut — strictly restricted to staff/cashier/pharmacist/manager/admin roles */}
        {isStaffWorkspaceVisible ? (
          <View
            style={[
              styles.section,
              { backgroundColor: theme.surface, borderColor: theme.border },
            ]}
          >
            <Text style={[styles.sectionHeading, { color: theme.mutedText }]}>
              STAFF WORKSPACE
            </Text>
            <Pressable
              accessibilityRole="button"
              style={({ pressed }) => [styles.menuItem, pressed && styles.itemPressed]}
              onPress={() => router.push('/(tabs)/operations')}
            >
              <View style={[styles.menuIconWrap, { backgroundColor: theme.primarySoft }]}>
                <Layers size={18} color={theme.primary} />
              </View>
              <View style={styles.menuCopy}>
                <Text style={[styles.menuTitle, { color: theme.text }]}>
                  Operations Command Center
                </Text>
                <Text style={[styles.menuSub, { color: theme.mutedText }]}>
                  Dashboard, Orders, Prescriptions, Reports & Admin
                </Text>
              </View>
              <ChevronRight size={18} color={theme.mutedText} />
            </Pressable>
          </View>
        ) : null}

        {/* App version and admin-only diagnostics (five taps on version row). */}
        <View
          style={[
            styles.section,
            { backgroundColor: theme.surface, borderColor: theme.border },
          ]}
        >
          <Text style={[styles.sectionHeading, { color: theme.mutedText }]}>
            APP INFORMATION
          </Text>
          <Pressable
            onPress={handleVersionTap}
            accessibilityRole="text"
            style={styles.infoRow}
          >
            <ShieldCheck size={16} color={theme.mutedText} />
            <Text style={[styles.infoLabel, { color: theme.mutedText }]}>App Build:</Text>
            <Text style={[styles.infoValue, { color: theme.text }]}>
              MediQuick Mobile v1.0.0
            </Text>
          </Pressable>

          {showDeveloperInfo ? (
            <View
              style={[
                styles.devInfoBox,
                { borderTopColor: theme.borderLight },
              ]}
            >
              <View style={styles.infoRow}>
                <ShieldCheck size={16} color={theme.mutedText} />
                <Text style={[styles.infoLabel, { color: theme.mutedText }]}>
                  API connection:
                </Text>
                <Text
                  style={[styles.infoValue, { color: theme.text }]}
                  numberOfLines={1}
                >
                  {isApiConfigured ? 'Available' : 'Unavailable'}
                </Text>
              </View>
              <View style={styles.infoRow}>
                <Info size={16} color={theme.mutedText} />
                <Text style={[styles.infoLabel, { color: theme.mutedText }]}>
                  Environment:
                </Text>
                <Text
                  style={[styles.infoValue, { color: theme.text }]}
                  numberOfLines={1}
                >
                  {__DEV__ ? 'Development' : 'Production'}
                </Text>
              </View>
              <Text style={[styles.devHint, { color: theme.mutedText }]}>
                Admin diagnostics active — tap App Build again to hide
              </Text>
            </View>
          ) : null}
        </View>

        {/* Deliberately separated destructive account action. */}
        {user ? (
          <View style={styles.signOutSection}>
            <Text style={[styles.signOutHeading, { color: theme.mutedText }]}>ACCOUNT SECURITY</Text>
            <Text style={[styles.signOutHint, { color: theme.mutedText }]}>Remove this account from this device.</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Sign out"
              accessibilityState={{ disabled: signingOut }}
              style={({ pressed }) => [
                styles.signOutBtn,
                {
                  backgroundColor: theme.dangerSoft,
                  borderColor: theme.danger,
                  opacity: pressed || signingOut ? 0.65 : 1,
                },
              ]}
              onPress={handleLogout}
              disabled={signingOut}
            >
              <LogOut size={16} color={theme.danger} />
              <Text style={[styles.signOutText, { color: theme.danger }]}>
                {signingOut ? 'Signing Out…' : 'Sign Out'}
              </Text>
            </Pressable>
          </View>
        ) : null}

        <View style={styles.footerSpace} />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },
  topHeader: {
    paddingHorizontal: layout.spacing.lg,
    paddingVertical: 14,
    borderBottomWidth: 1,
  },
  topHeaderTitle: {
    fontSize: 20,
    fontWeight: '800',
    letterSpacing: -0.3,
  },
  container: {
    flex: 1,
  },
  scrollContent: {
    padding: layout.spacing.lg,
    paddingBottom: 24,
  },
  headerCard: {
    borderRadius: layout.radius.xl,
    padding: layout.spacing.lg,
    borderWidth: 1,
    marginBottom: layout.spacing.lg,
    shadowColor: '#0b3156',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06,
    shadowRadius: 8,
    elevation: 2,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'transparent',
  },
  avatar: {
    width: 60,
    height: 60,
    borderRadius: 20,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: {
    fontSize: 26,
    fontWeight: '900',
  },
  userCopy: {
    marginLeft: layout.spacing.md,
    flex: 1,
    backgroundColor: 'transparent',
  },
  username: {
    fontSize: 20,
    fontWeight: '800',
    letterSpacing: -0.4,
  },
  badgeRow: {
    marginTop: 4,
    backgroundColor: 'transparent',
  },
  guestSubtitle: {
    fontSize: 12,
    marginTop: 2,
    lineHeight: 16,
  },
  emailRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: layout.spacing.md,
    paddingTop: layout.spacing.md,
    borderTopWidth: 1,
    backgroundColor: 'transparent',
  },
  emailText: {
    fontSize: 13,
    fontWeight: '500',
  },
  signOutSection: {
    marginTop: layout.spacing.xl,
    marginBottom: layout.spacing.lg,
    paddingTop: layout.spacing.md,
    borderTopWidth: 1,
    borderTopColor: 'transparent',
    backgroundColor: 'transparent',
  },
  signOutHeading: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.8,
    marginBottom: 4,
  },
  signOutHint: { fontSize: 12, marginBottom: layout.spacing.sm },
  signOutBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 12,
    borderRadius: layout.radius.md,
    borderWidth: 1,
  },
  signOutText: {
    fontSize: 14,
    fontWeight: '700',
  },
  signInBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginTop: layout.spacing.md,
    paddingVertical: 12,
    borderRadius: layout.radius.md,
  },
  signInBtnText: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: '700',
  },
  section: {
    borderRadius: layout.radius.lg,
    borderWidth: 1,
    padding: layout.spacing.md,
    marginBottom: layout.spacing.lg,
  },
  sectionHeading: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.8,
    marginBottom: layout.spacing.sm,
    paddingHorizontal: 4,
  },
  menuItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    paddingHorizontal: 4,
    borderRadius: layout.radius.sm,
  },
  itemPressed: {
    opacity: 0.7,
  },
  menuIconWrap: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: layout.spacing.md,
  },
  menuCopy: {
    flex: 1,
    backgroundColor: 'transparent',
  },
  menuTitle: {
    fontSize: 14,
    fontWeight: '700',
  },
  menuSub: {
    fontSize: 11,
    marginTop: 2,
  },
  infoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 8,
    paddingHorizontal: 4,
    backgroundColor: 'transparent',
  },
  infoLabel: {
    fontSize: 12,
    fontWeight: '600',
  },
  infoValue: {
    fontSize: 12,
    fontWeight: '700',
    flex: 1,
    textAlign: 'right',
  },
  devInfoBox: {
    marginTop: 4,
    paddingTop: 6,
    borderTopWidth: 1,
    backgroundColor: 'transparent',
  },
  devHint: {
    fontSize: 11,
    paddingHorizontal: 4,
    paddingBottom: 2,
  },
  footerSpace: {
    height: 24,
    backgroundColor: 'transparent',
  },
});
