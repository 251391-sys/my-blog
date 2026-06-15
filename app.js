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

const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    cb(null, uploadDir);
  },
  filename: function (req, file, cb) {
    const safeName = file.originalname.replace(/\s+/g, '-');
    cb(null, Date.now() + '-' + safeName);
  }
});

const upload = multer({ storage });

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

function formatPostContent(content, imageUrls = []) {
  let html = escapeHtml(content || '');
  const imageTags = imageUrls
    .slice(0, 10)
    .map((url, index) => {
      if (!url) return '';
      return `<img src="${url}" alt="Post image ${index + 1}" class="article-inline-image" />`;
    })
    .filter(Boolean);

  imageTags.forEach((tag, index) => {
    const placeholder = new RegExp(`\\[image${index + 1}\\]`, 'gi');
    html = html.replace(placeholder, tag);
  });

  const usedPlaceholders = (content || '').match(/\[image([1-9]|10)\]/gi) || [];
  const usedIndexes = new Set(usedPlaceholders.map((match) => Number(match.replace(/\D/g, '')) - 1));

  imageTags.forEach((tag, index) => {
    if (!usedIndexes.has(index)) {
      html += `<br/><br/>${tag}`;
    }
  });

  html = html.replace(/\[image([1-9]|10)\]/gi, '');
  return html.replace(/\r\n|\r|\n/g, '<br/>');
}

const ADMIN_EMAIL = 'delaneygoodwin5335@gmail.com';

function isAdmin(user) {
  return Boolean(user && user.email && user.email.toLowerCase() === ADMIN_EMAIL);
}

function adminOnly(req, res, next) {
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
        photo_url TEXT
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

        if (!hasPhotoUrl) {
          db.run('ALTER TABLE about ADD COLUMN photo_url TEXT', (alterErr) => {
            if (alterErr && !/duplicate column name/i.test(String(alterErr.message))) {
              console.error('Failed to add photo_url column to about table:', alterErr);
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
  const categoryLabel = getCategoryLabel(req.params.slug);
  if (!categoryLabel) {
    return res.status(404).send('Category not found.');
  }
  renderPostsPage(res, categoryLabel);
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

      res.render('post', {
        post: {
          ...post,
          tags,
          contentFormatted: formatPostContent(post.content, contentImageUrls)
        }
      });
    }
  );
});

app.get('/auth/google', passport.authenticate('google', { scope: ['profile', 'email'] }));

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

app.get('/admin', adminOnly, (req, res) => {
  const messages = {
    postCreated: 'Post created successfully.',
    artAdded: 'Art item added to the gallery.',
    postDeleted: 'Post deleted.',
    artDeleted: 'Art item deleted.',
    aboutUpdated: 'About page updated successfully.'
  };

  const message = messages[req.query.msg] || null;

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

        res.render('admin', {
          message,
          aboutContent: aboutRow?.content || '',
          aboutPhotoUrl: aboutRow?.photo_url || '',
          artItems,
          posts
        });
      });
    });
  });
});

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
      content_image_urls
    } = req.body;
    const isPinned = pinned === 'on' ? 1 : 0;

    const mainFile = req.files?.image_file?.[0] || null;
    const contentFiles = req.files?.content_image_files || [];

    const finalImageUrl = mainFile ? `/uploads/${mainFile.filename}` : (image_url || '');

  const parsedContentUrls = Array.isArray(content_image_urls)
    ? content_image_urls
    : String(content_image_urls || '')
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);

  const fileUrls = contentFiles.map((file) => `/uploads/${file.filename}`);
  const contentImageUrls = [...fileUrls, ...parsedContentUrls].slice(0, 10);

  if (!title || !summary || !published_at || !finalImageUrl || !content) {
    return res.status(400).send('Missing required post fields. Provide an image file or image URL.');
  }

  db.run(
    'INSERT INTO posts (title, summary, published_at, image_url, pinned, content, categories, content_image_urls) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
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
});

app.post('/admin/art', adminOnly, upload.single('art_image_file'), (req, res) => {
  const { image_url, title, info } = req.body;
  const file = req.file;
  const finalSrc = file ? `/uploads/${file.filename}` : (image_url || '');

  if (!finalSrc || !title) {
    return res.status(400).send('Missing required art fields. Provide an image file or image URL and a title.');
  }

  db.run(
    'INSERT INTO art_items (src, title, info) VALUES (?, ?, ?)',
    [finalSrc, title, info || ''],
    function (err) {
      if (err) {
        console.error('Database insert error:', err);
        return res.status(500).send('Unable to add art item.');
      }
      res.redirect('/admin?msg=artAdded');
    }
  );
});

app.post('/admin/posts/:id/delete', adminOnly, (req, res) => {
  const id = Number(req.params.id);
  if (!id) return res.status(400).send('Invalid post id');

  console.log('Admin delete post request, id=', id);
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

app.post('/admin/about', adminOnly, upload.single('about_image_file'), (req, res) => {
  const { about_content, about_image_url } = req.body;
  const file = req.file;
  const newPhotoUrl = file ? `/uploads/${file.filename}` : (about_image_url || null);

  if (!about_content) {
    return res.status(400).send('Missing about content.');
  }

  db.get('SELECT photo_url FROM about WHERE id = 1', (getErr, existingRow) => {
    if (getErr) {
      console.error('Database query error:', getErr);
      return res.status(500).send('Unable to update about page.');
    }

    const finalPhotoUrl = newPhotoUrl !== null ? newPhotoUrl : existingRow?.photo_url || null;

    db.run(
      'INSERT OR REPLACE INTO about (id, content, photo_url) VALUES (1, ?, ?)',
      [about_content, finalPhotoUrl],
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
