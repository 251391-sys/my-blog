require('dotenv').config();
const express = require('express');
const path = require('path');
const fs = require('fs');
const sqlite3 = require('sqlite3').verbose();
const session = require('express-session');
const passport = require('passport');
const GoogleStrategy = require('passport-google-oauth20').Strategy;
const multer = require('multer');

const app = express();
const PORT = process.env.PORT || 3000;
const dbPath = path.join(__dirname, 'data', 'blog.db');
const dbExists = fs.existsSync(dbPath);

const missingEnv = [];
if (!process.env.GOOGLE_CLIENT_ID) missingEnv.push('GOOGLE_CLIENT_ID');
if (!process.env.GOOGLE_CLIENT_SECRET) missingEnv.push('GOOGLE_CLIENT_SECRET');
if (!process.env.SESSION_SECRET) missingEnv.push('SESSION_SECRET');

if (missingEnv.length > 0) {
  console.error('Missing required environment variables:', missingEnv.join(', '));
  console.error('Please add them to your .env file before starting the app.');
  process.exit(1);
}

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.use(express.static(path.join(__dirname, 'public')));
app.use(express.urlencoded({ extended: false }));
app.use(
  session({
    secret: process.env.SESSION_SECRET || 'keyboard-cat',
    resave: false,
    saveUninitialized: false,
    cookie: { maxAge: 24 * 60 * 60 * 1000 }
  })
);
app.use(passport.initialize());
app.use(passport.session());

const db = new sqlite3.Database(dbPath);

// Ensure uploads directory exists and configure multer
const uploadDir = path.join(__dirname, 'public', 'uploads');
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

let fileCounter = 0;
const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    cb(null, uploadDir);
  },
  filename: function (req, file, cb) {
    const safeName = file.originalname.replace(/\s+/g, '-');
    // Use timestamp + counter to ensure unique filenames even for multiple files in same request
    cb(null, Date.now() + '-' + (++fileCounter) + '-' + safeName);
  }
});

const upload = multer({ storage });
const previewUpload = multer({ storage: multer.memoryStorage() });

const categoryPages = {
  reviews: 'Reviews',
  lifestyle: 'Lifestyle',
  media: 'Media',
  running: 'Running',
  school: 'School',
  travel: 'Travel'
};

function getCategoryLabel(slug) {
  return categoryPages[slug?.toLowerCase()] || null;
}

function escapeHtml(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function parseContentImageUrls(content_image_urls) {
  if (Array.isArray(content_image_urls)) {
    return content_image_urls.filter(Boolean);
  }
  return String(content_image_urls || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function getFilePreviewUrl(file) {
  if (!file) return null;
  if (file.buffer) {
    return `data:${file.mimetype};base64,${file.buffer.toString('base64')}`;
  }
  return `/uploads/${file.filename}`;
}

function buildPreviewPost(fields, files = {}, existing = {}) {
  const title = fields.title || '';
  const summary = fields.summary || '';
  const published_at = fields.published_at || '';
  const content = fields.content || '';
  const categories = fields.categories || '';
  const tags = categories
    ? categories.split(',').map((tag) => tag.trim()).filter(Boolean)
    : [];

  const heroFile = files.image_file?.[0] || null;
  const imageUrl = heroFile
    ? getFilePreviewUrl(heroFile)
    : fields.image_url || existing.existing_image_url || '';

  const uploadedInlineFiles = uniqueUrls((files.content_image_files || []).map(getFilePreviewUrl).filter(Boolean));
  const parsedContentUrls = uniqueUrls(parseContentImageUrls(fields.content_image_urls));

  let contentImageUrls = uniqueUrls([...uploadedInlineFiles, ...parsedContentUrls]);
  if (!contentImageUrls.length && Array.isArray(existing.existing_content_image_urls)) {
    contentImageUrls = uniqueUrls(existing.existing_content_image_urls).slice(0, 10);
  }

  return {
    id: existing.id || null,
    title,
    summary,
    published_at,
    image_url: imageUrl,
    content,
    categories,
    tags,
    content_image_urls: contentImageUrls,
    contentFormatted: formatPostContent(content, contentImageUrls)
  };
}

function saveDataUrlToFile(dataUrl, hintName = 'preview-image') {
  if (!dataUrl || typeof dataUrl !== 'string') return null;
  const match = dataUrl.match(/^data:(.+);base64,(.+)$/);
  if (!match) return null;
  const mime = match[1];
  const base64 = match[2];
  const ext = mime.split('/')[1] || 'png';
  const safeHint = String(hintName).replace(/[^a-z0-9.-]/gi, '-').toLowerCase();
  const filename = Date.now() + '-' + (++fileCounter) + '-' + safeHint + '.' + ext;
  const dest = path.join(uploadDir, filename);
  try {
    fs.writeFileSync(dest, Buffer.from(base64, 'base64'));
    return `/uploads/${filename}`;
  } catch (err) {
    console.error('Failed to write preview image file:', err);
    return null;
  }
}

function uniqueUrls(urls = []) {
  const seen = new Set();
  return (urls || []).filter((url) => {
    if (!url) return false;
    if (seen.has(url)) return false;
    seen.add(url);
    return true;
  });
}

function formatPostContent(content, imageUrls = []) {
  let html = escapeHtml(content || '');
  imageUrls = uniqueUrls(imageUrls).slice(0, 10);
  
  // Create image tags with preserved indices (1-indexed)
  const imageTagMap = {};
  imageUrls.forEach((url, index) => {
    imageTagMap[index + 1] = `<img src="${url}" alt="Post image ${index + 1}" class="article-inline-image" />`;
  });

  // Replace placeholders with corresponding images (preserves original indices)
  for (let i = 1; i <= 10; i++) {
    if (imageTagMap[i]) {
      const placeholder = new RegExp(`\\[image${i}\\]`, 'gi');
      html = html.replace(placeholder, imageTagMap[i]);
    }
  }

  // Track which image indices are used in the content
  const usedPlaceholders = (content || '').match(/\[image([1-9]|10)\]/gi) || [];
  const usedIndexes = new Set(usedPlaceholders.map((match) => Number(match.replace(/\D/g, ''))));

  // Add unused images at the end of the content
  for (let i = 1; i <= 10; i++) {
    if (imageTagMap[i] && !usedIndexes.has(i)) {
      html += `<br/><br/>${imageTagMap[i]}`;
    }
  }

  // Clean up any remaining placeholders
  html = html.replace(/\[image([1-9]|10)\]/gi, '');
  return html.replace(/\r\n|\r|\n/g, '<br/>');
}

const ADMIN_EMAIL = 'delaneygoodwin5335@gmail.com';

function isAdmin(user) {
  return Boolean(user && user.email && user.email.toLowerCase() === ADMIN_EMAIL);
}

function adminOnly(req, res, next) {
  if (!req.user) {
    return res.redirect('/auth/google');
  }
  if (!isAdmin(req.user)) {
    return res.status(403).send('Admin access only.');
  }
  next();
}

function renderPostsPage(res, categoryLabel) {
  db.all(
    `SELECT id, title, summary, published_at, image_url, pinned, categories FROM posts ORDER BY pinned DESC, published_at DESC`,
    (err, rows) => {
      if (err) {
        console.error('Database query error:', err);
        return res.status(500).send('Unable to load blog posts.');
      }

      const filteredRows = categoryLabel
        ? rows.filter((post) => {
            const tags = (post.categories || '')
              .split(',')
              .map((tag) => tag.trim().toLowerCase())
              .filter(Boolean);
            return tags.includes(categoryLabel.toLowerCase());
          })
        : rows;

      const posts = filteredRows.map((post) => ({
        ...post,
        pinned: post.pinned === 1
      }));

      const newestIndex = posts.findIndex(() => true);
      if (newestIndex >= 0) posts[newestIndex].isNewest = true;

      const pinnedIndex = posts.findIndex((post) => post.pinned);
      if (pinnedIndex >= 0) posts[pinnedIndex].isPinned = true;

      const pageTitle = categoryLabel ? categoryLabel : 'Blog';
      const heroTitle = categoryLabel ? `${categoryLabel} posts and stories.` : 'Thoughts, experiments, and improvements.';
      const heroCopy = categoryLabel
        ? `Showing posts tagged ${categoryLabel}.`
        : 'Browse posts, discover the latest updates, and read the stories behind each idea.';

      res.render('index', {
        posts,
        pageTitle,
        heroTitle,
        heroCopy
      });
    }
  );
}

passport.serializeUser((user, done) => {
  done(null, user.id);
});

passport.deserializeUser((id, done) => {
  db.get('SELECT id, google_id, display_name, email, photo_url FROM users WHERE id = ?', [id], (err, row) => {
    if (err) return done(err);
    done(null, row || false);
  });
});

passport.use(
  new GoogleStrategy(
    {
      clientID: process.env.GOOGLE_CLIENT_ID,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET,
      callbackURL: process.env.GOOGLE_CALLBACK_URL || 'http://localhost:3000/auth/google/callback'
    },
    (accessToken, refreshToken, profile, done) => {
      const email = profile.emails?.[0]?.value || null;
      const photo = profile.photos?.[0]?.value || null;

      db.get('SELECT id, google_id, display_name, email, photo_url FROM users WHERE google_id = ?', [profile.id], (err, existingUser) => {
        if (err) return done(err);
        if (existingUser) {
          return done(null, existingUser);
        }

        db.run(
          'INSERT INTO users (google_id, display_name, email, photo_url) VALUES (?, ?, ?, ?)',
          [profile.id, profile.displayName || 'Google User', email, photo],
          function (insertErr) {
            if (insertErr) return done(insertErr);
            db.get('SELECT id, google_id, display_name, email, photo_url FROM users WHERE id = ?', [this.lastID], (getErr, newUser) => {
              if (getErr) return done(getErr);
              done(null, newUser);
            });
          }
        );
      });
    }
  )
);

app.use((req, res, next) => {
  res.locals.user = req.user || null;
  res.locals.isAdmin = isAdmin(req.user);
  res.locals.path = req.path;
  next();
});

// Build a dynamic category list (preset + discovered from posts) and expose to views
app.use((req, res, next) => {
  db.all('SELECT categories FROM posts', (err, rows) => {
    if (err) {
      console.error('Failed to load categories:', err);
      // fallback to preset categories
      res.locals.categoryList = Object.keys(categoryPages).map((slug) => ({ slug, label: categoryPages[slug] }));
      return next();
    }

    const found = new Set();
    // include preset categories first
    Object.keys(categoryPages).forEach((slug) => found.add(slug));

    rows.forEach((r) => {
      if (!r || !r.categories) return;
      r.categories.split(',').map((c) => c.trim()).filter(Boolean).forEach((label) => {
        const slug = String(label).toLowerCase().replace(/\s+/g, '-');
        found.add(JSON.stringify({ slug, label }));
      });
    });

    // Build objects, merging preset labels when available
    const listMap = new Map();
    // add preset entries
    Object.keys(categoryPages).forEach((slug) => listMap.set(slug, { slug, label: categoryPages[slug] }));

    // add discovered entries
    rows.forEach((r) => {
      if (!r || !r.categories) return;
      r.categories.split(',').map((c) => c.trim()).filter(Boolean).forEach((label) => {
        const slug = String(label).toLowerCase().replace(/\s+/g, '-');
        if (!listMap.has(slug)) listMap.set(slug, { slug, label });
      });
    });

    // Convert to array and sort by label
    const categoryList = Array.from(listMap.values()).sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: 'base' }));
    res.locals.categoryList = categoryList;
    next();
  });
});

app.use((req, res, next) => {
  db.get('SELECT banner_image_url FROM about WHERE id = 1', (err, row) => {
    if (err) {
      console.error('Database query error:', err);
      res.locals.bannerImageUrl = '';
      return next();
    }
    res.locals.bannerImageUrl = row?.banner_image_url || '';
    next();
  });
});

function seedDatabase() {
  const seedPosts = [
    {
      title: 'Welcome to my personal blog',
      summary: 'A pinned introduction to the blog with a quick overview of what to expect.',
      published_at: '2026-06-10',
      image_url: 'https://picsum.photos/seed/pinned/1000/700',
      pinned: 1,
      content: 'This is the pinned introductory post for the blog. It will always stay at the top so visitors can get oriented quickly.',
      categories: 'Introduction, Blog, Featured'
    },
    {
      title: 'Newest post: Building a landing page',
      summary: 'How I designed the blog index to feature cards, hover details, and a clean layout.',
      published_at: '2026-06-10',
      image_url: 'https://picsum.photos/seed/newest/1000/700',
      pinned: 0,
      content: 'This post explains the first step in building the blog landing page using Express, EJS, and SQLite.',
      categories: 'Design, Development, UX'
    },
    {
      title: 'Styling blog cards with hover overlays',
      summary: 'A quick look at how the blog cards reveal extra details when the user hovers over them.',
      published_at: '2026-06-08',
      image_url: 'https://picsum.photos/seed/hover/1000/700',
      pinned: 0,
      content: 'The CSS overlay adds depth and interaction to each blog card while keeping the layout clean and responsive.',
      categories: 'CSS, Interaction, Frontend'
    }
  ];

  const insert = db.prepare(`
    INSERT INTO posts (title, summary, published_at, image_url, pinned, content, categories)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  seedPosts.forEach((post) => {
    insert.run(post.title, post.summary, post.published_at, post.image_url, post.pinned, post.content, post.categories || '');
  });

  insert.finalize();
}

function setupDatabase() {
  db.serialize(() => {
    db.run(`
      CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        google_id TEXT UNIQUE NOT NULL,
        display_name TEXT,
        email TEXT,
        photo_url TEXT,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP
      )
    `);

    db.run(`
      CREATE TABLE IF NOT EXISTS posts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT NOT NULL,
        summary TEXT NOT NULL,
        published_at TEXT NOT NULL,
        image_url TEXT NOT NULL,
        pinned INTEGER NOT NULL DEFAULT 0,
        content TEXT NOT NULL,
        categories TEXT NOT NULL DEFAULT '',
        content_image_urls TEXT DEFAULT '[]'
      )
    `, (createErr) => {
      if (createErr) {
        console.error('Database creation error:', createErr);
        return;
      }

      db.get('SELECT COUNT(*) AS count FROM posts', (countErr, row) => {
        if (countErr) {
          console.error('Database count error:', countErr);
          return;
        }

        if (row.count === 0) {
          seedDatabase();
        }
      });
    });

    db.run(`
      CREATE TABLE IF NOT EXISTS about (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        content TEXT NOT NULL,
        photo_url TEXT,
        banner_image_url TEXT
      )
    `, (createErr) => {
      if (createErr) {
        console.error('Database creation error:', createErr);
        return;
      }

      db.all('PRAGMA table_info(about)', (pragmaErr, columns) => {
        if (pragmaErr) {
          console.error('Failed to inspect about table schema:', pragmaErr);
          return;
        }

        const hasPhotoUrl = Array.isArray(columns)
          ? columns.some((column) => String(column.name).toLowerCase() === 'photo_url')
          : false;
        const hasBannerUrl = Array.isArray(columns)
          ? columns.some((column) => String(column.name).toLowerCase() === 'banner_image_url')
          : false;

        if (!hasPhotoUrl) {
          db.run('ALTER TABLE about ADD COLUMN photo_url TEXT', (alterErr) => {
            if (alterErr && !/duplicate column name/i.test(String(alterErr.message))) {
              console.error('Failed to add photo_url column to about table:', alterErr);
            }
          });
        }

        if (!hasBannerUrl) {
          db.run('ALTER TABLE about ADD COLUMN banner_image_url TEXT', (alterErr) => {
            if (alterErr && !/duplicate column name/i.test(String(alterErr.message))) {
              console.error('Failed to add banner_image_url column to about table:', alterErr);
            }
          });
        }
      });
    });

    db.run(`
      CREATE TABLE IF NOT EXISTS art_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        src TEXT NOT NULL,
        title TEXT NOT NULL DEFAULT '',
        info TEXT NOT NULL DEFAULT ''
      )
    `, (createErr) => {
      if (createErr) {
        console.error('Database creation error:', createErr);
        return;
      }

      db.get('SELECT COUNT(*) AS count FROM art_items', (countErr, row) => {
        if (countErr) {
          console.error('Database count error:', countErr);
          return;
        }

        if (row.count === 0) {
          const insert = db.prepare('INSERT INTO art_items (src, title, info) VALUES (?, ?, ?)');
          initialArtItems.forEach((item) => insert.run(item.src, item.title, item.info));
          insert.finalize();
        }
      });
    });

    db.run(`
      CREATE TABLE IF NOT EXISTS comments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        post_id INTEGER NOT NULL,
        user_id INTEGER NOT NULL,
        user_name TEXT NOT NULL,
        user_email TEXT,
        text TEXT NOT NULL,
        approved INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(post_id) REFERENCES posts(id),
        FOREIGN KEY(user_id) REFERENCES users(id)
      )
    `, (createErr) => {
      if (createErr) {
        console.error('Database creation error:', createErr);
        return;
      }
    });

    db.get('SELECT COUNT(*) AS count FROM about', (countErr, row) => {
      if (countErr) {
        console.error('Database count error:', countErr);
        return;
      }

      if (row.count === 0) {
        db.run(
          'INSERT INTO about (id, content) VALUES (1, ?)',
          [
            'Hi, I’m [Your Name].\n\nThis is placeholder text for the About page. Later I’ll update this section with a fuller story about my background, interests, and the reasons I write.'
          ]
        );
      }
    });

    db.all('PRAGMA table_info(posts)', (infoErr, columns) => {
      if (infoErr) {
        console.error('Database schema inspection error:', infoErr);
        return;
      }

      const hasCategories = columns.some((column) => column.name === 'categories');
      if (!hasCategories) {
        db.run('ALTER TABLE posts ADD COLUMN categories TEXT DEFAULT ""', (alterErr) => {
          if (alterErr) {
            console.error('Failed to add categories column:', alterErr);
          }
        });
      }

      const hasContentImageUrls = Array.isArray(columns)
        ? columns.some((column) => String(column.name).toLowerCase() === 'content_image_urls')
        : false;
      if (!hasContentImageUrls) {
        db.run('ALTER TABLE posts ADD COLUMN content_image_urls TEXT DEFAULT "[]"', (alterErr) => {
          if (alterErr && !/duplicate column name/i.test(String(alterErr.message))) {
            console.error('Failed to add content_image_urls column:', alterErr);
          }
        });
      }
    });
  });
}

app.get('/', (req, res) => {
  renderPostsPage(res, null);
});

app.get('/category/:slug', (req, res) => {
  const slug = req.params.slug;
  // Check preset labels first
  if (categoryPages[slug]) return renderPostsPage(res, categoryPages[slug]);

  // Otherwise search post categories for a matching slug
  db.all('SELECT categories FROM posts', (err, rows) => {
    if (err) {
      console.error('Database query error:', err);
      return res.status(500).send('Unable to load category.');
    }
    let foundLabel = null;
    rows.forEach((r) => {
      if (!r || !r.categories) return;
      r.categories.split(',').map((c) => c.trim()).filter(Boolean).forEach((label) => {
        const s = String(label).toLowerCase().replace(/\s+/g, '-');
        if (s === slug) foundLabel = label;
      });
    });
    if (!foundLabel) return res.status(404).send('Category not found.');
    renderPostsPage(res, foundLabel);
  });
});

app.get('/posts/:id', (req, res) => {
  db.get(
    'SELECT id, title, summary, published_at, image_url, content, categories, content_image_urls FROM posts WHERE id = ?',
    [req.params.id],
    (err, post) => {
      if (err) {
        console.error('Database query error:', err);
        return res.status(500).send('Unable to load the article.');
      }
      if (!post) {
        return res.status(404).send('Article not found.');
      }

      const tags = post.categories
        ? post.categories.split(',').map((tag) => tag.trim()).filter(Boolean)
        : [];

      let contentImageUrls = [];
      try {
        contentImageUrls = Array.isArray(post.content_image_urls)
          ? post.content_image_urls
          : JSON.parse(post.content_image_urls || '[]');
      } catch (parseErr) {
        contentImageUrls = [];
      }

      db.all(
        'SELECT id, user_name, text, created_at FROM comments WHERE post_id = ? AND approved = 1 ORDER BY created_at DESC',
        [req.params.id],
        (commentErr, comments) => {
          if (commentErr) {
            console.error('Database query error:', commentErr);
            comments = [];
          }

          res.render('post', {
            message: req.query.msg || null,
            post: {
              ...post,
              tags,
              contentFormatted: formatPostContent(post.content, contentImageUrls),
              comments: comments || []
            }
          });
        }
      );
    }
  );
});

app.get('/auth/google', passport.authenticate('google', { scope: ['profile', 'email'] }));

app.post('/posts/:id/comments', (req, res) => {
  if (!req.user) {
    return res.redirect('/auth/google');
  }

  const postId = Number(req.params.id);
  const text = String(req.body.comment || '').trim();
  if (!postId || !text) {
    return res.redirect(`/posts/${req.params.id}?msg=commentError`);
  }

  db.run(
    'INSERT INTO comments (post_id, user_id, user_name, user_email, text, approved) VALUES (?, ?, ?, ?, ?, 0)',
    [postId, req.user.id, req.user.display_name || 'Anonymous', req.user.email || '', text],
    function (err) {
      if (err) {
        console.error('Database insert error:', err);
        return res.redirect(`/posts/${req.params.id}?msg=commentError`);
      }
      res.redirect(`/posts/${req.params.id}?msg=commentPending`);
    }
  );
});

app.get(
  '/auth/google/callback',
  passport.authenticate('google', {
    failureRedirect: '/'
  }),
  (req, res) => {
    if (isAdmin(req.user)) {
      return res.redirect('/admin');
    }
    res.redirect('/');
  }
);

app.get('/logout', (req, res, next) => {
  req.logout((err) => {
    if (err) return next(err);
    req.session.destroy(() => {
      res.redirect('/');
    });
  });
});

const initialArtItems = [
  { src: 'https://picsum.photos/id/1011/1200/800', title: 'Mountain View', info: 'Oil on canvas, 2024.' },
  { src: 'https://picsum.photos/id/1025/800/1000', title: 'Sparrow', info: 'Ink and watercolor study.' },
  { src: 'https://picsum.photos/id/1043/1000/700', title: 'Coastal Light', info: 'Mixed media seascape.' },
  { src: 'https://picsum.photos/id/1069/900/900', title: 'Quiet Street', info: 'Photographic print.' },
  { src: 'https://picsum.photos/id/1074/1000/700', title: 'Abstract Study', info: 'Acrylic on panel.' }
];

function renderAdminDashboard(req, res, options = {}) {
  const messages = {
    postCreated: 'Post created successfully.',
    postUpdated: 'Post updated successfully.',
    artAdded: 'Art item added to the gallery.',
    postDeleted: 'Post deleted.',
    artDeleted: 'Art item deleted.',
    aboutUpdated: 'About page updated successfully.',
    commentApproved: 'Comment approved.',
    commentRejected: 'Comment rejected.',
    commentDeleted: 'Comment deleted.'
  };

  const message = options.message || messages[req.query.msg] || null;

  db.get('SELECT content, photo_url FROM about WHERE id = 1', (aboutErr, aboutRow) => {
    if (aboutErr) {
      console.error('Database query error:', aboutErr);
      return res.status(500).send('Unable to load admin dashboard.');
    }

    db.all('SELECT id, src, title, info FROM art_items ORDER BY id DESC', (artErr, artItems) => {
      if (artErr) {
        console.error('Database query error:', artErr);
        return res.status(500).send('Unable to load admin dashboard.');
      }

      db.all('SELECT id, title, published_at FROM posts ORDER BY published_at DESC', (postsErr, posts) => {
        if (postsErr) {
          console.error('Database query error:', postsErr);
          return res.status(500).send('Unable to load admin dashboard.');
        }

        db.all(
          `SELECT comments.id, comments.post_id, comments.user_name, comments.text, comments.created_at, posts.title AS post_title
           FROM comments
           JOIN posts ON posts.id = comments.post_id
           WHERE comments.approved = 0
           ORDER BY comments.created_at DESC`,
          (commentsErr, pendingComments) => {
            if (commentsErr) {
              console.error('Database query error:', commentsErr);
              return res.status(500).send('Unable to load admin dashboard.');
            }

            res.render('admin', {
              message,
              aboutContent: aboutRow?.content || '',
              aboutPhotoUrl: aboutRow?.photo_url || '',
              aboutBannerImageUrl: aboutRow?.banner_image_url || '',
              artItems,
              posts,
              pendingComments,
              editPost: options.editPost || null
            });
          }
        );
      });
    });
  });
}

app.get('/admin', adminOnly, (req, res) => {
  renderAdminDashboard(req, res);
});

app.get('/admin/posts/:id/edit/?', adminOnly, (req, res) => {
  const id = Number(req.params.id);
  if (!id) {
    return res.status(400).send('Invalid post id.');
  }

  db.get(
    'SELECT id, title, summary, published_at, image_url, content, categories, content_image_urls FROM posts WHERE id = ?',
    [id],
    (err, post) => {
      if (err) {
        console.error('Database query error:', err);
        return res.status(500).send('Unable to load post for editing.');
      }
      if (!post) {
        return res.status(404).send('Post not found.');
      }

      let contentImageUrls = [];
      try {
        contentImageUrls = Array.isArray(post.content_image_urls)
          ? post.content_image_urls
          : JSON.parse(post.content_image_urls || '[]');
      } catch (parseErr) {
        contentImageUrls = [];
      }

      renderAdminDashboard(req, res, {
        editPost: {
          ...post,
          content_image_urls: contentImageUrls,
          content_image_urls_text: contentImageUrls.join('\n')
        }
      });
    }
  );
});

app.post(
  '/admin/posts/preview',
  adminOnly,
  previewUpload.fields([
    { name: 'image_file', maxCount: 1 },
    { name: 'content_image_files', maxCount: 10 }
  ]),
  (req, res) => {
    const post = buildPreviewPost(req.body, req.files);
    res.render('post', { 
      post, 
      isPreview: true,
      previewMode: 'new',
      formData: req.body
    });
  }
);

app.post(
  '/admin/posts/:id/preview',
  adminOnly,
  previewUpload.fields([
    { name: 'image_file', maxCount: 1 },
    { name: 'content_image_files', maxCount: 10 }
  ]),
  (req, res) => {
    const id = Number(req.params.id);
    if (!id) {
      return res.status(400).send('Invalid post id.');
    }

    let existingContentImageUrls = [];
    try {
      existingContentImageUrls = JSON.parse(req.body.existing_content_image_urls || '[]');
    } catch (parseErr) {
      existingContentImageUrls = [];
    }

    const post = buildPreviewPost(req.body, req.files, {
      id,
      existing_image_url: req.body.existing_image_url || '',
      existing_content_image_urls: existingContentImageUrls
    });

    res.render('post', { 
      post, 
      isPreview: true,
      previewMode: 'edit',
      formData: req.body
    });
  }
);

app.post(
  '/admin/posts/:id',
  adminOnly,
  upload.fields([
    { name: 'image_file', maxCount: 1 },
    { name: 'content_image_files', maxCount: 10 }
  ]),
  (req, res) => {
    const id = Number(req.params.id);
    if (!id) {
      return res.status(400).send('Invalid post id.');
    }

    const {
      title,
      summary,
      published_at,
      image_url,
      content,
      categories,
      pinned,
      content_image_urls,
      preview
    } = req.body;
    const isPinned = pinned === 'on' ? 1 : 0;
    const isPreview = preview === '1';

    const mainFile = req.files?.image_file?.[0] || null;
    const contentFiles = req.files?.content_image_files || [];
    // If preview supplied an image as a data URL, save it to disk and use that as image_url
    let previewImageUrl = null;
    if (!mainFile && !image_url && req.body.preview_image_data) {
      previewImageUrl = saveDataUrlToFile(req.body.preview_image_data, 'hero');
    }
    const existingImageUrl = req.body.existing_image_url || '';
    const existingContentImageUrls = (() => {
      try {
        return JSON.parse(req.body.existing_content_image_urls || '[]');
      } catch (parseErr) {
        return [];
      }
    })();

    const finalImageUrl = mainFile ? `/uploads/${mainFile.filename}` : (image_url || previewImageUrl || existingImageUrl || '');

    let parsedContentUrls = Array.isArray(content_image_urls)
      ? content_image_urls
      : String(content_image_urls || '')
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter(Boolean);

    // If preview inline images were supplied as data URLs, save them to disk and prepend
    if (req.body.preview_content_image_data) {
      try {
        const previewInline = JSON.parse(req.body.preview_content_image_data || '[]');
        const saved = (previewInline || []).map((d, idx) => saveDataUrlToFile(d, 'inline-' + (idx + 1))).filter(Boolean);
        parsedContentUrls = [...saved, ...parsedContentUrls];
      } catch (e) {
        console.error('Failed to parse preview_content_image_data', e);
      }
    }

    const fileUrls = uniqueUrls(contentFiles.map((file) => `/uploads/${file.filename}`));
    const contentImageUrls = uniqueUrls(fileUrls.concat(parsedContentUrls)).slice(0, 10);

    if (!title || !summary || !published_at || !finalImageUrl || !content) {
      if (isPreview) {
        const previewPost = buildPreviewPost(req.body, req.files, {
          id,
          existing_image_url: existingImageUrl,
          existing_content_image_urls: existingContentImageUrls
        });
        return res.render('post', { post: previewPost, isPreview: true });
      }
      return res.status(400).send('Missing required post fields. Provide an image file or image URL.');
    }

    if (isPreview) {
      const previewPost = buildPreviewPost(req.body, req.files, {
        id,
        existing_image_url: existingImageUrl,
        existing_content_image_urls: existingContentImageUrls
      });
      return res.render('post', { post: previewPost, isPreview: true });
    }

    db.run(
      'UPDATE posts SET title = ?, summary = ?, published_at = ?, image_url = ?, pinned = ?, content = ?, categories = ?, content_image_urls = ? WHERE id = ?',
      [
        title,
        summary,
        published_at,
        finalImageUrl,
        isPinned,
        content,
        categories || '',
        JSON.stringify(contentImageUrls),
        id
      ],
      function (err) {
        if (err) {
          console.error('Database update error:', err);
          return res.status(500).send('Unable to update post.');
        }
        res.redirect('/admin?msg=postUpdated');
      }
    );
  }
);



app.post(
  '/admin/posts',
  adminOnly,
  upload.fields([
    { name: 'image_file', maxCount: 1 },
    { name: 'content_image_files', maxCount: 10 }
  ]),
  (req, res) => {
    const {
      title,
      summary,
      published_at,
      image_url,
      content,
      categories,
      pinned,
      content_image_urls,
      preview
    } = req.body;
    const isPinned = pinned === 'on' ? 1 : 0;
    const isPreview = preview === '1';

    const mainFile = req.files?.image_file?.[0] || null;
    const contentFiles = req.files?.content_image_files || [];
    // If preview supplied an image as a data URL, save it to disk and use that as image_url
    let previewImageUrl = null;
    if (!mainFile && !image_url && req.body.preview_image_data) {
      previewImageUrl = saveDataUrlToFile(req.body.preview_image_data, 'hero');
    }
    const finalImageUrl = mainFile ? `/uploads/${mainFile.filename}` : (image_url || previewImageUrl || '');

    let parsedContentUrls = Array.isArray(content_image_urls)
      ? content_image_urls
      : String(content_image_urls || '')
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter(Boolean);

    if (req.body.preview_content_image_data) {
      try {
        const previewInline = JSON.parse(req.body.preview_content_image_data || '[]');
        const saved = (previewInline || []).map((d, idx) => saveDataUrlToFile(d, 'inline-' + (idx + 1))).filter(Boolean);
        parsedContentUrls = [...saved, ...parsedContentUrls];
      } catch (e) {
        console.error('Failed to parse preview_content_image_data', e);
      }
    }

    const fileUrls = uniqueUrls(contentFiles.map((file) => `/uploads/${file.filename}`));
    const contentImageUrls = uniqueUrls(fileUrls.concat(parsedContentUrls)).slice(0, 10);

    if (isPreview) {
      const previewPost = buildPreviewPost(req.body, req.files);
      return res.render('post', { post: previewPost, isPreview: true });
    }

    if (!title || !summary || !published_at || !finalImageUrl || !content) {
      return res.status(400).send('Missing required post fields. Provide an image file or image URL.');
    }

    db.run(
      'INSERT INTO posts (title, summary, published_at, image_url, pinned, content, categories, content_image_urls) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [
        title,
        summary,
        published_at,
        finalImageUrl,
        isPinned,
        content,
        categories || '',
        JSON.stringify(contentImageUrls)
      ],
      function (err) {
        if (err) {
          console.error('Database insert error:', err);
          return res.status(500).send('Unable to create post.');
        }
        res.redirect('/admin?msg=postCreated');
      }
    );
  }
);

app.post('/admin/comments/:id/approve', adminOnly, (req, res) => {
  const id = Number(req.params.id);
  if (!id) return res.status(400).send('Invalid comment id');

  db.run('UPDATE comments SET approved = 1 WHERE id = ?', [id], function (err) {
    if (err) {
      console.error('Database update error:', err);
      return res.status(500).send('Unable to approve comment.');
    }
    res.redirect('/admin?msg=commentApproved');
  });
});

app.post('/admin/comments/:id/reject', adminOnly, (req, res) => {
  const id = Number(req.params.id);
  if (!id) return res.status(400).send('Invalid comment id');

  db.run('DELETE FROM comments WHERE id = ?', [id], function (err) {
    if (err) {
      console.error('Database delete error:', err);
      return res.status(500).send('Unable to reject comment.');
    }
    res.redirect('/admin?msg=commentRejected');
  });
});

app.post('/admin/comments/:id/delete', adminOnly, (req, res) => {
  const id = Number(req.params.id);
  if (!id) return res.status(400).send('Invalid comment id');

  db.run('DELETE FROM comments WHERE id = ?', [id], function (err) {
    if (err) {
      console.error('Database delete error:', err);
      return res.status(500).send('Unable to delete comment.');
    }
    res.redirect('/admin?msg=commentDeleted');
  });
});

app.post('/admin/posts/:id/delete', adminOnly, (req, res) => {
  const id = Number(req.params.id);
  if (!id) return res.status(400).send('Invalid post id');

  db.run('DELETE FROM posts WHERE id = ?', [id], function (err) {
    if (err) {
      console.error('Database delete error:', err);
      return res.status(500).send('Unable to delete post.');
    }
    console.log('Deleted post, changes=', this.changes);
    res.redirect('/admin?msg=postDeleted');
  });
});

app.post('/admin/art/:id/delete', adminOnly, (req, res) => {
  const id = Number(req.params.id);
  if (!id) return res.status(400).send('Invalid art id');
  console.log('Admin delete art request, id=', id);
  db.run('DELETE FROM art_items WHERE id = ?', [id], function (err) {
    if (err) {
      console.error('Database delete error:', err);
      return res.status(500).send('Unable to delete art item.');
    }
    console.log('Deleted art item, changes=', this.changes);
    res.redirect('/admin?msg=artDeleted');
  });
});

app.post('/admin/about', adminOnly, upload.fields([
  { name: 'about_image_file', maxCount: 1 },
  { name: 'banner_image_file', maxCount: 1 }
]), (req, res) => {
  const { about_content, about_image_url, banner_image_url } = req.body;
  const photoFile = req.files?.about_image_file?.[0] || null;
  const bannerFile = req.files?.banner_image_file?.[0] || null;
  const newPhotoUrl = photoFile ? `/uploads/${photoFile.filename}` : (about_image_url || null);
  const newBannerUrl = bannerFile ? `/uploads/${bannerFile.filename}` : (banner_image_url || null);

  if (!about_content) {
    return res.status(400).send('Missing about content.');
  }

  db.get('SELECT photo_url, banner_image_url FROM about WHERE id = 1', (getErr, existingRow) => {
    if (getErr) {
      console.error('Database query error:', getErr);
      return res.status(500).send('Unable to update about page.');
    }

    const finalPhotoUrl = newPhotoUrl !== null ? newPhotoUrl : existingRow?.photo_url || null;
    const finalBannerUrl = newBannerUrl !== null ? newBannerUrl : existingRow?.banner_image_url || null;

    db.run(
      'INSERT OR REPLACE INTO about (id, content, photo_url, banner_image_url) VALUES (1, ?, ?, ?)',
      [about_content, finalPhotoUrl, finalBannerUrl],
      function (err) {
        if (err) {
          console.error('Database insert error:', err);
          return res.status(500).send('Unable to update about page.');
        }
        res.redirect('/admin?msg=aboutUpdated');
      }
    );
  });
});

setupDatabase();

app.get('/art', (req, res) => {
  db.all('SELECT id, src, title, info FROM art_items ORDER BY id DESC', (err, items) => {
    if (err) {
      console.error('Database query error:', err);
      return res.status(500).send('Unable to load art gallery.');
    }
    res.render('art', { items });
  });
});

app.get('/about', (req, res) => {
  db.get('SELECT content, photo_url FROM about WHERE id = 1', (err, row) => {
    if (err) {
      console.error('Database query error:', err);
      return res.status(500).send('Unable to load about page.');
    }
    res.render('about', {
      aboutContent: row?.content || '',
      aboutPhotoUrl: row?.photo_url || ''
    });
  });
});

const server = app.listen(PORT, () => {
  console.log(`Blog landing page running at http://localhost:${PORT}`);
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`Port ${PORT} is already in use. Stop the existing process or set PORT to a different value.`);
    process.exit(1);
  }
  throw err;
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`Port ${PORT} is already in use. Stop the existing process or set PORT to a different value.`);
    process.exit(1);
  }
  throw err;
});
