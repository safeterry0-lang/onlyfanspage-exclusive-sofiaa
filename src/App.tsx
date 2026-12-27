import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  ArrowUp,
  ArrowUpRight,
  BadgeCheck,
  Check,
  ChevronRight,
  CircleUserRound,
  Eye,
  Grid3X3,
  Heart,
  Home,
  Image,
  LockKeyhole,
  MapPin,
  Mail,
  MoreHorizontal,
  Send,
  Share2,
  UserRound,
  X,
  Zap,
} from 'lucide-react';
import type { Session } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';
import { fetchCheckoutStatus, type SubscriptionPlanId, type SubscriptionStatus } from '@/lib/checkout';
import { CryptoCheckout } from '@/components/CryptoCheckout';
import { profileConfig, type ProfilePost } from '@/config';

const PLAN_OPTIONS = [
  ['monthly', profileConfig.subscriptions.monthly],
  ['quarterly', profileConfig.subscriptions.quarterly],
] as const satisfies ReadonlyArray<readonly [SubscriptionPlanId, { title: string; price: string; detail: string }]>;

function getPlanAmount(plan: SubscriptionPlanId): string | undefined {
  const match = profileConfig.subscriptions[plan].price.match(/\d+(?:\.\d+)?/);
  return match?.[0];
}

type Tab = 'posts' | 'media';
type AuthMode = 'signin' | 'signup';

type FallbackImageProps = {
  src: string;
  alt: string;
  className?: string;
  fallbackLabel: string;
  variant?: 'cover' | 'avatar' | 'post' | 'media';
};

function FallbackImage({ src, alt, className = '', fallbackLabel, variant = 'post' }: FallbackImageProps) {
  const [hasError, setHasError] = useState(false);

  if (hasError) {
    return <div className={`image-fallback image-fallback-${variant} ${className}`} role="img" aria-label={fallbackLabel}><Image size={variant === 'avatar' ? 20 : 28} strokeWidth={1.5} /><span>{fallbackLabel}</span></div>;
  }

  return <img src={src} alt={alt} className={className} onError={() => setHasError(true)} />;
}

function App() {
  const [hasEntered, setHasEntered] = useState(false);
  const [leaveMessage, setLeaveMessage] = useState('');
  const [activeTab, setActiveTab] = useState<Tab>('posts');
  const [toast, setToast] = useState('');
  const [session, setSession] = useState<Session | null>(null);
  const [likedPosts, setLikedPosts] = useState<Set<string>>(new Set());
  const [authOpen, setAuthOpen] = useState(false);
  const [authMode, setAuthMode] = useState<AuthMode>('signup');
  const [pendingPostId, setPendingPostId] = useState<string | null>(null);
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authError, setAuthError] = useState('');
  const [authMessage, setAuthMessage] = useState('');
  const [authSubmitting, setAuthSubmitting] = useState(false);
  const [subscription, setSubscription] = useState<SubscriptionStatus | null>(null);
  const [checkoutPlan, setCheckoutPlan] = useState<SubscriptionPlanId | null>(null);
  const [tipOpen, setTipOpen] = useState(false);
  const subscriptionRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!supabase) return;
    let mounted = true;
    supabase.auth.getSession().then(({ data }) => {
      if (mounted) setSession(data.session);
    }).catch(() => {
      // Ignore transient auth lookup failures; the profile stays usable.
    });
    const { data } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (mounted) setSession(nextSession);
    });
    return () => {
      mounted = false;
      data.subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    const accessToken = session?.access_token;
    if (!accessToken) {
      setSubscription(null);
      return;
    }
    let mounted = true;
    fetchCheckoutStatus(accessToken).then((result) => {
      if (mounted && result) setSubscription(result.subscription);
    });
    return () => {
      mounted = false;
    };
  }, [session?.access_token]);

  const scrollToSubscription = () => subscriptionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });

  const showToast = (message: string) => {
    setToast(message);
    window.setTimeout(() => setToast(''), 2600);
  };

  const copyProfileLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      showToast(profileConfig.labels.copySuccess);
    } catch {
      showToast(profileConfig.labels.copyUnavailable);
    }
  };

  const openAuth = (postId: string) => {
    setPendingPostId(postId);
    setAuthMode('signup');
    setAuthError('');
    setAuthMessage('');
    setAuthOpen(true);
  };

  const switchAuthMode = (mode: AuthMode) => {
    setAuthMode(mode);
    setAuthError('');
    setAuthMessage('');
  };

  const handleLike = (postId: string) => {
    if (!session) {
      openAuth(postId);
      return;
    }
    setLikedPosts((current) => {
      const next = new Set(current);
      if (next.has(postId)) next.delete(postId);
      else next.add(postId);
      return next;
    });
  };

  const handleSubscribe = (plan: SubscriptionPlanId) => {
    if (checkoutPlan) return;
    setCheckoutPlan(plan);
  };

  const handleAuthSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setAuthError('');
    setAuthMessage('');
    if (!supabase) {
      setAuthError('Sign-in is not configured on this site yet.');
      return;
    }
    const cleanUsername = username.trim().replace(/^@/, '');
    if (authMode === 'signup' && !/^[a-zA-Z0-9._]{3,24}$/.test(cleanUsername)) {
      setAuthError('Choose a username with 3–24 letters, numbers, dots or underscores.');
      return;
    }
    setAuthSubmitting(true);
    try {
      if (authMode === 'signup') {
        const { data, error } = await supabase.auth.signUp({
          email,
          password,
          options: { data: { username: cleanUsername } },
        });
        if (error) {
          setAuthError(error.message);
          return;
        }
        if (!data.session) {
          setAuthMode('signin');
          setAuthMessage('Account created. Check your email to confirm it, then sign in.');
          return;
        }
      } else {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) {
          setAuthError(error.message);
          return;
        }
      }
      if (pendingPostId && pendingPostId !== 'subscription') setLikedPosts((current) => new Set(current).add(pendingPostId));
      setAuthOpen(false);
      setPendingPostId(null);
      setUsername('');
      setEmail('');
      setPassword('');
    } catch {
      setAuthError('Authentication is temporarily unavailable. Please try again later.');
    } finally {
      setAuthSubmitting(false);
    }
  };

  const accountUsername = typeof session?.user.user_metadata?.username === 'string'
    ? session.user.user_metadata.username
    : '';

  if (!hasEntered) {
    return (
      <main className="entry-shell">
        <section className="entry-card" aria-labelledby="entry-title">
          <img className="entry-profile-image" src={profileConfig.profile.avatarImage} alt={profileConfig.profile.displayName} />
          <p className="eyebrow">{profileConfig.entry.eyebrow}</p>
          <h1 id="entry-title">{profileConfig.entry.title}</h1>
          <p className="entry-body">{profileConfig.entry.body}</p>
          <div className="entry-rule" />
          <button className="primary-button entry-button" onClick={() => setHasEntered(true)}>{profileConfig.entry.confirmLabel}<ArrowUpRight size={18} /></button>
          <button className="text-button" onClick={() => setLeaveMessage(profileConfig.entry.leaveMessage)}>{profileConfig.entry.leaveLabel}</button>
          <p className="entry-note">{leaveMessage || profileConfig.entry.note}</p>
        </section>
        <div className="entry-footer"><span className="online-dot" /> {profileConfig.profile.status}</div>
      </main>
    );
  }

  return (
    <main className="app-shell">
      <div className="profile-frame">
        <header className="topbar">
          <div className="topbar-brand"><img className="brand-logo" src="/1000092768.png" alt="Sofia Amelia logo" /><span>{profileConfig.profile.displayName}</span>{accountUsername && <span className="topbar-username">@{accountUsername}</span>}</div>
          <div className="topbar-actions">
            {toast && <span className="share-toast" role="status">{toast}</span>}
            <button className="icon-button topbar-back" onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })} aria-label="Back to top"><ArrowUp size={19} /></button>
            <button className="icon-button topbar-share" onClick={copyProfileLink} aria-label={profileConfig.labels.share}><Share2 size={19} /></button>
          </div>
        </header>

        <section className="hero-section" aria-label="Creator profile header">
          <div className="cover-wrap"><FallbackImage src={profileConfig.profile.coverImage} alt={profileConfig.labels.coverAlt} fallbackLabel={profileConfig.labels.missingImage} variant="cover" /></div>
          <div className="profile-actions">
            <div className="avatar-ring"><FallbackImage src={profileConfig.profile.avatarImage} alt={profileConfig.profile.displayName} fallbackLabel={profileConfig.labels.missingImage} variant="avatar" /></div>
            <div className="action-group">{toast && <span className="share-toast" role="status">{toast}</span>}<button className="share-button" onClick={copyProfileLink} aria-label={profileConfig.labels.share}><Share2 size={19} /></button></div>
          </div>
          <div className="profile-intro">
            <div className="name-row"><h1>{profileConfig.profile.displayName}</h1><VerifiedBadge size={21} label={profileConfig.profile.verificationLabel} /></div>
            <div className="meta-row"><span>{profileConfig.profile.username}</span><span className="meta-divider">•</span><span className="online-status"><span className="online-dot" />{profileConfig.profile.status}</span></div>
            <div className="details-row"><span>{profileConfig.profile.joined}</span><span className="detail-location"><MapPin size={14} />{profileConfig.profile.location}</span></div>
            <p className="profile-description">{profileConfig.profile.description}</p>
            <button type="button" className="tip-button" onClick={() => setTipOpen(true)}><Heart size={13} /> {profileConfig.labels.tipButton}</button>
            <div className="audience-line"><span><CircleUserRound size={15} />{profileConfig.profile.followers}</span><span className="audience-divider" /><span>{profileConfig.labels.audienceNote}</span></div>
          </div>
        </section>

        <section className="subscription-section" ref={subscriptionRef} aria-labelledby="subscription-heading">
          <div className="section-heading-row"><div><p className="eyebrow">Exclusive access</p><h2 id="subscription-heading">{profileConfig.subscriptions.heading}</h2><p className="section-subheading">{profileConfig.subscriptions.subheading}</p></div><div className="access-badge"><Zap size={14} fill="currentColor" /> {profileConfig.labels.accessBadge}</div></div>
          <div className="plan-list">{PLAN_OPTIONS.map(([planId, plan]) => <button key={plan.title} className="plan-card" disabled={checkoutPlan !== null} onClick={() => handleSubscribe(planId)}><div className="plan-copy"><span className="plan-title">{plan.title}</span><span className="plan-detail">{plan.detail}</span></div><div className="plan-price-wrap"><span className="plan-price">{plan.price}</span><span className="plan-arrow"><ArrowUpRight size={17} /></span></div></button>)}</div>
          {subscription?.active && <p className="secure-note"><Check size={14} /> Subscription active until {new Date(subscription.active_until).toLocaleDateString()}</p>}
          <p className="secure-note"><Check size={14} /> {profileConfig.labels.secureNote}</p>
        </section>

        <section className="content-section" aria-label="Creator content">
          <div className="tabs" role="tablist" aria-label="Profile content tabs">
            <button className={activeTab === 'posts' ? 'tab active' : 'tab'} onClick={() => setActiveTab('posts')} role="tab" aria-selected={activeTab === 'posts'}><span>{profileConfig.labels.postsTab}</span><span className="tab-count">209</span></button>
            <button className={activeTab === 'media' ? 'tab active' : 'tab'} onClick={() => setActiveTab('media')} role="tab" aria-selected={activeTab === 'media'}><span>{profileConfig.labels.mediaTab}</span><span className="tab-count">209</span></button>
          </div>
          {activeTab === 'posts' ? <div className="post-feed">{profileConfig.posts.map((post) => <PostCard key={post.id} post={post} onUnlock={scrollToSubscription} onLike={handleLike} isLiked={likedPosts.has(post.id)} />)}<SubscribeGate onUnlock={scrollToSubscription} /></div> : <div className="media-grid">{profileConfig.posts.map((post) => <MediaTile key={post.id} post={post} onUnlock={scrollToSubscription} />)}</div>}
        </section>

        <nav className="bottom-nav" aria-label="Profile navigation"><button className="bottom-nav-item active" onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })} aria-label="Home"><Home size={20} /></button><button className="bottom-nav-item" onClick={() => setActiveTab('posts')} aria-label={profileConfig.labels.postsTab}><Grid3X3 size={19} /></button><button className="bottom-nav-item" onClick={() => setActiveTab('media')} aria-label={profileConfig.labels.mediaTab}><UserRound size={20} /></button><button className="bottom-nav-item" onClick={copyProfileLink} aria-label={profileConfig.labels.share}><Share2 size={19} /></button></nav>
        <footer className="profile-footer"><div className="footer-brand"><img className="brand-logo" src="/1000092768.png" alt="Sofia Amelia logo" /><span>{profileConfig.labels.footerBrand}</span></div><span>{profileConfig.labels.footerNote}</span></footer>
      </div>
      {authOpen && <AuthModal mode={authMode} username={username} email={email} password={password} error={authError} message={authMessage} submitting={authSubmitting} onUsernameChange={setUsername} onEmailChange={setEmail} onPasswordChange={setPassword} onModeChange={switchAuthMode} onSubmit={handleAuthSubmit} onClose={() => setAuthOpen(false)} />}
      {checkoutPlan && <CryptoCheckout planTitle={profileConfig.subscriptions[checkoutPlan].title} amount={getPlanAmount(checkoutPlan)} onClose={() => setCheckoutPlan(null)} />}
      {tipOpen && <CryptoCheckout planTitle={profileConfig.labels.tipButton} onClose={() => setTipOpen(false)} />}
    </main>
  );
}

function VerifiedBadge({ size, label }: { size: number; label: string }) {
  return <span className="verified-badge" aria-label={label}><BadgeCheck className="verified-shape" size={size} fill="currentColor" /><Check className="verified-check" size={Math.max(8, Math.round(size * 0.52))} strokeWidth={3} /></span>;
}

function SubscribeGate({ onUnlock }: { onUnlock: () => void }) {
  return <section className="subscribe-gate" aria-labelledby="subscribe-gate-heading"><div className="subscribe-gate-icon"><LockKeyhole size={18} /></div><p className="subscribe-gate-eyebrow">Exclusive access</p><h3 id="subscribe-gate-heading">{profileConfig.labels.subscribeToSeeMore}</h3><p>{profileConfig.labels.morePics}</p><button className="unlock-button" onClick={onUnlock}>{profileConfig.labels.subscribeToSeeMore}<ChevronRight size={15} /></button></section>;
}

function PostCard({ post, onUnlock, onLike, isLiked }: { post: ProfilePost; onUnlock: () => void; onLike: (postId: string) => void; isLiked: boolean }) {
  return <article className="post-card"><div className="post-header"><FallbackImage src={profileConfig.profile.avatarImage} alt={profileConfig.profile.displayName} fallbackLabel={profileConfig.labels.missingImage} variant="avatar" className="post-avatar" /><div className="post-byline"><div className="post-name-line"><strong>{profileConfig.profile.displayName}</strong><VerifiedBadge size={14} label={profileConfig.profile.verificationLabel} /></div><span>{post.date}</span></div><button className="post-more" aria-label={profileConfig.labels.postOptions}><MoreHorizontal size={19} /></button></div><p className="post-caption">{post.caption}</p><div className="post-image-wrap"><FallbackImage src={post.image} alt={post.locked ? profileConfig.labels.lockedImageAlt : profileConfig.labels.openImageAlt} fallbackLabel={profileConfig.labels.missingImage} variant="post" className={post.locked ? 'post-image blurred-image' : 'post-image'} />{post.locked && <LockedOverlay onUnlock={onUnlock} />}{!post.locked && <div className="image-tag"><ArrowUpRight size={12} /> {profileConfig.labels.previewLabel}</div>}</div><div className="post-footer"><button className={isLiked ? 'post-stat-button liked' : 'post-stat-button'} onClick={() => onLike(post.id)}><Heart size={16} fill={isLiked ? 'currentColor' : 'none'} /> {post.likes + (isLiked ? 1 : 0)} {profileConfig.labels.likesLabel}</button><span><Eye size={15} /> {post.views.toLocaleString()} {profileConfig.labels.viewsLabel}</span></div></article>;
}

function LockedOverlay({ onUnlock }: { onUnlock: () => void }) {
  return <div className="locked-overlay"><div className="lock-icon"><LockKeyhole size={20} /></div><span className="locked-label">{profileConfig.labels.lockedLabel}</span><button className="unlock-button" onClick={onUnlock}>{profileConfig.labels.unlock}<ChevronRight size={15} /></button></div>;
}

function MediaTile({ post, onUnlock }: { post: ProfilePost; onUnlock: () => void }) {
  return <button className="media-tile" onClick={post.locked ? onUnlock : undefined} aria-label={post.locked ? profileConfig.labels.unlock : post.caption}><FallbackImage src={post.image} alt={post.locked ? profileConfig.labels.lockedImageAlt : profileConfig.labels.openImageAlt} fallbackLabel={profileConfig.labels.missingImage} variant="media" className={post.locked ? 'media-image blurred-image' : 'media-image'} />{post.locked && <div className="media-lock"><LockKeyhole size={16} /></div>}{!post.locked && <div className="media-open"><ArrowUpRight size={13} /></div>}</button>;
}

type AuthModalProps = {
  mode: AuthMode;
  username: string;
  email: string;
  password: string;
  error: string;
  message: string;
  submitting: boolean;
  onUsernameChange: (value: string) => void;
  onEmailChange: (value: string) => void;
  onPasswordChange: (value: string) => void;
  onModeChange: (mode: AuthMode) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onClose: () => void;
};

function AuthModal({ mode, username, email, password, error, message, submitting, onUsernameChange, onEmailChange, onPasswordChange, onModeChange, onSubmit, onClose }: AuthModalProps) {
  const isSignUp = mode === 'signup';
  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={onClose}>
      <div className="auth-modal" role="dialog" aria-modal="true" aria-labelledby="auth-title" onMouseDown={(event) => event.stopPropagation()}>
        <button className="modal-close" onClick={onClose} aria-label={isSignUp ? 'Close sign up dialog' : 'Close sign in dialog'}><X size={19} /></button>
        <div className="modal-mark"><img src="/1000092768.png" alt="" /></div>
        <p className="eyebrow">Private access</p>
        <h2 id="auth-title">{isSignUp ? 'Create your account' : 'Sign in to like'}</h2>
        <p className="modal-subtitle">{isSignUp ? "Pick a username to join and like Sofia's posts." : "Use your secure account to like Sofia's posts."}</p>
        <form onSubmit={onSubmit}>
          {isSignUp && <><label htmlFor="username">Username</label><input id="username" type="text" autoComplete="username" placeholder="e.g. sofiafan99" value={username} onChange={(event) => onUsernameChange(event.target.value)} minLength={3} maxLength={24} pattern="^@?[a-zA-Z0-9._]{3,24}$" title="3–24 letters, numbers, dots or underscores" required /></>}
          <label htmlFor="email">Email address</label>
          <input id="email" type="email" autoComplete="email" value={email} onChange={(event) => onEmailChange(event.target.value)} required />
          <label htmlFor="password">Password</label>
          <input id="password" type="password" autoComplete={isSignUp ? 'new-password' : 'current-password'} value={password} onChange={(event) => onPasswordChange(event.target.value)} minLength={6} required />
          {error && <p className="form-error">{error}</p>}
          {message && <p className="form-message">{message}</p>}
          <button className="modal-submit" type="submit" disabled={submitting}>{submitting ? 'Please wait...' : isSignUp ? 'Create account' : 'Sign in securely'}<Send size={16} /></button>
        </form>
        <button type="button" className="auth-switch" onClick={() => onModeChange(isSignUp ? 'signin' : 'signup')}>{isSignUp ? 'Already have an account? Sign in' : "Don't have an account? Sign up"}</button>
        <p className="auth-note"><Mail size={13} /> Passwords are handled securely and never stored in a CSV.</p>
      </div>
    </div>
  );
}

export default App;
