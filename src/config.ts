export type ProfilePost = {
  id: string;
  date: string;
  caption: string;
  image: string;
  locked: boolean;
  likes: number;
  views: number;
};

export const profileConfig = {
  site: {
    pageTitle: 'Sofia Amelia | Creator profile',
  },
  entry: {
    eyebrow: 'Private profile',
    title: 'A little more Sofia, just for you.',
    body: 'This page contains mature creator content. Please confirm you are 18 or older to continue.',
    confirmLabel: 'I am 18 or older',
    leaveLabel: 'Leave',
    leaveMessage: 'You need to be 18 or older to view this profile.',
    note: 'By entering, you confirm you meet the age requirement.',
  },
  profile: {
    displayName: 'Sofia Amelia',
    username: '@sofiaamelia',
    joined: 'Joined July 2023',
    location: 'Clermont, Georgia',
    description: 'Here is my exclusive side',
    followers: '2,367 followers',
    status: 'Online now',
    verificationLabel: 'Verified creator',
    coverImage: '/new_banner.jpg',
    avatarImage: '/IMG-20261225-WA0042.jpg',
  },
  subscriptions: {
    heading: 'Come a little closer',
    subheading: 'The private side of Sofia, delivered to you.',
    monthly: { title: 'Subscribe', price: '$19.99 / month', detail: 'Cancel any time' },
    quarterly: { title: '3 months', price: '$49.99', detail: 'Save $9.98' },
  },
  posts: [
    {
      id: 'post-01',
      date: '29 December 2026, 9:42 AM',
      caption: 'A little country mood today. Should I keep the hat on?',
      image: '/IMG-20261225-WA0040.jpg',
      locked: false,
      likes: 684,
      views: 12480,
    },
    {
      id: 'post-02',
      date: '28 December 2026, 8:16 PM',
      caption: 'A private little preview from tonight. The rest is waiting for you inside.',
      image: '/IMG-20261225-WA0033.jpg',
      locked: true,
      likes: 927,
      views: 18740,
    },
    {
      id: 'post-03',
      date: 'February 18, 2026',
      caption: 'Pink skies, soft light, and a mood I wanted to keep all to myself.',
      image: '/IMG-20261225-WA0039.jpg',
      locked: false,
      likes: 512,
      views: 8360,
    },
    {
      id: 'post-04',
      date: 'February 15, 2026',
      caption: 'A quiet little hello from my favorite corner of the room.',
      image: '/IMG-20261225-WA0035.jpg',
      locked: false,
      likes: 748,
      views: 15620,
    },
  ] satisfies ProfilePost[],
  labels: {
    postsTab: 'Posts',
    mediaTab: 'Media',
    share: 'Share profile',
    copySuccess: 'Link copied',
    copyUnavailable: 'Copy unavailable',
    postOptions: 'More post options',
    coverAlt: 'Creator cover image',
    openImageAlt: 'Sofia Amelia preview',
    lockedImageAlt: 'Locked post preview',
    unlock: 'Subscribe to unlock',
    lockedLabel: 'Subscribers only',
    previewLabel: 'Preview',
    subscribeToSeeMore: 'Subscribe to see more',
    morePics: '206 more posts to see',
    likesLabel: 'likes',
    viewsLabel: 'views',
    missingImage: 'Image preview coming soon',
    audienceNote: '209 posts · 1.2M views',
    tipButton: 'Tip Sofia',
    accessBadge: 'VIP',
    secureNote: 'Secure checkout · Instant access',
    footerBrand: 'SA / private',
    footerNote: 'Thank you for supporting independent creators.',
  },
} as const;
