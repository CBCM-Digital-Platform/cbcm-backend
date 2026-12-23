# CBCM Backend API

Backend API for the CBCM (Clinical Based Clinical Mentoring) Digital Platform.

## Features

- User authentication with JWT tokens
- Role-based access control (admin, facility_admin, mentor, mentee)
- Password management (change, reset, forgot password)
- Refresh token rotation
- In-app notifications with optional Firebase Cloud Messaging push delivery
- API documentation with Swagger UI

## Getting Started

### Prerequisites

- Node.js (v18 or higher)
- PostgreSQL database
- npm or yarn

### Installation

1. Clone the repository
2. Install dependencies:
```bash
npm install
```

3. Configure environment variables (create `.env` file):
```env
NODE_ENV=development
PORT=5000
DATABASE_URL=postgresql://username:password@host:5432/database
JWT_ACCESS_SECRET=your-secret-at-least-32-characters
JWT_REFRESH_SECRET=your-refresh-secret-at-least-32-characters
JWT_ACCESS_EXPIRES_IN=15m
JWT_REFRESH_EXPIRES_IN=30d
PASSWORD_RESET_EXPIRES_IN=1h
FRONTEND_URL=http://localhost:3000
CORS_ORIGIN=*
```

4. Run database migrations (creates admin user):
```bash
npm run migrate
```

### Running Locally

1. Start the development server:
```bash
npm run dev
```

2. The server will start on port 5000 and you'll see:
```
✓ Database connection established successfully
✓ Server running on port 5000
✓ API Documentation: http://localhost:5000/api/docs
```

3. Visit the API documentation:
   - Swagger UI: http://localhost:5000/api/docs
   - Health check: http://localhost:5000/

### Seeding Initial Admin User

The admin user is created via database migration:

**Run migrations:**
```bash
npm run migrate
```

This will:
- Create all database tables
- Seed the initial admin user
- Email: `admin@cbcm.org`
- Password: `Admin@123`
- You will be required to change this password on first login

**Undo migrations (if needed):**
```bash
npm run migrate:undo
```

The migration is idempotent - it checks if the admin user already exists before creating, so it's safe to run multiple times.

## API Endpoints

### Authentication
- `POST /api/v1/auth/login` - Login with email and password
- `POST /api/v1/auth/refresh-token` - Refresh access token
- `POST /api/v1/auth/logout` - Logout and revoke tokens
- `POST /api/v1/auth/forgot-password` - Request password reset
- `POST /api/v1/auth/reset-password` - Reset password with token
- `POST /api/v1/auth/change-password` - Change authenticated user's password
- `GET /api/v1/auth/session` - Validate current session

### Users
- `GET /api/v1/users/me` - Get current user profile
- `PATCH /api/v1/users/me` - Update current user profile
- `GET /api/v1/users/me/preferences` - Get user preferences
- `PATCH /api/v1/users/me/preferences` - Update user preferences
- `GET /api/v1/users` - List users (admin only)
- `GET /api/v1/users/:id` - Get user by ID (admin only)
- `POST /api/v1/users` - Create user (admin only)
- `PATCH /api/v1/users/:id/status` - Update user status (admin only)

### News and Landing Page

Landing-page content is stored in the News table as a protected configuration record, alongside article records. The migration transfers existing landing-page content into News storage and removes the separate landing-page table. Reads initialize the default configuration only if it does not exist. The admin editor requires the existing system administrator role (`admin`, used by the Super Admin account).

- `GET /api/v1/news/landing-page` - Public read; no authentication required.
- `GET /api/v1/news/admin/landing-page` - Read editor content; authenticated system administrator only.
- `PATCH /api/v1/news/admin/landing-page` - Partially update page content and section order; authenticated system administrator only.

The PATCH body uses `{ "content": { ... } }`. It recursively merges supplied objects with saved content, so omitted groups and fields are preserved. Any supplied array replaces that entire array; send the complete desired card list when adding, reordering, or removing cards. `content.section_order` is an ordered list containing `hero`, `how_it_works`, `news`, `roles`, `impact`, and `footer`. The remaining content contains `navigation` (`logo_url`, `logo_alt`, `brand_label`, `login_button_label`, `items` of `{ id, label, href, enabled }`), `hero` (`title`, `highlight`, `description`, `image_url`, `image_alt`, `login_button_label`, `explore_button_label`), `how_it_works` (`eyebrow`, `title`, `highlight`, `description`, `cards` of `{ id, step, status, category, title, description, image_url, image_alt, features }`), `news_section` (`enabled`, `title`, `highlight`, `description`, `items` for custom cards; published News articles are populated dynamically), `roles` (`eyebrow`, `title`, `highlight`, `description`, `cards` of `{ id, label, eyebrow, title, description, image_url, image_alt, caption, subcaption, highlights, feature_cards }`, where `highlights` and `feature_cards` contain `{ title, description }`), `impact` (`eyebrow`, `title`, `description`, `stats` of `{ id, value, suffix, label, description }`, `cta` of `{ eyebrow, title, description, button_label }`), and `footer` (`logo_url`, `logo_alt`, `brand_label`, `tagline`, `login_link_label`, `links` of `{ id, label, href, enabled }`, `copyright`, `legal_note`).

Example partial update (changes the hero title and replaces only the how-it-works card list):

```json
{
  "content": {
    "hero": { "title": "Updated landing-page headline" },
    "how_it_works": {
      "cards": [{
        "id": "new-step",
        "step": "Step 04",
        "status": "New",
        "category": "Learning",
        "title": "New landing-page card",
        "description": "A newly added card.",
        "image_url": "/uploads/new-step.png",
        "image_alt": "New learning step",
        "features": ["Editable content"]
      }]
    }
  }
}
```

Example request:

```json
{
  "content": {
    "navigation": {
      "logo_url": "/uploads/cbcm-logo.png",
      "logo_alt": "CBCM",
      "brand_label": "CBCM",
      "login_button_label": "Log in",
      "items": [{ "id": "how-it-works", "label": "How it works", "href": "#how-it-works", "enabled": true }]
    },
    "hero": {
      "title": "Elevating Clinical Skills",
      "highlight": "Saving Lives",
      "description": "Clinical mentorship for frontline midwives.",
      "image_url": "/uploads/hero.png",
      "image_alt": "Midwives working together",
      "login_button_label": "Log in",
      "explore_button_label": "Explore"
    },
    "how_it_works": { "eyebrow": "Workflow", "title": "How it works", "highlight": "Together", "description": "A shared learning journey.", "cards": [] },
    "news_section": {
      "enabled": true,
      "title": "Latest news",
      "highlight": "from CBCM",
      "description": "Platform updates.",
      "items": [{
        "id": "story-1",
        "title": "A platform update",
        "summary": "A short story summary.",
        "content": "The full story content.",
        "cover_image_url": "/uploads/story.png",
        "category": "Updates",
        "published_at": "2026-12-22T09:00:00.000Z"
      }]
    },
    "roles": { "eyebrow": "Roles", "title": "A platform", "highlight": "for everyone", "description": "Tools for every user.", "cards": [] },
    "impact": { "eyebrow": "Impact", "title": "Better outcomes", "description": "Building clinical capacity.", "stats": [], "cta": { "eyebrow": "Join us", "title": "Get started", "description": "Sign in to continue.", "button_label": "Log in" } },
    "footer": { "logo_url": "/uploads/cbcm-logo.png", "logo_alt": "CBCM", "brand_label": "CBCM", "tagline": "Clinical mentorship.", "login_link_label": "Log in", "links": [], "copyright": "© CBCM", "legal_note": "" }
  }
}
```

Successful reads and updates return the complete saved content in this envelope. Published News CRUD articles are populated dynamically in `news_section.items`:

```json
{
  "success": true,
  "data": {
    "content": {
      "navigation": { "logo_url": "", "logo_alt": "CBCM", "brand_label": "CBCM", "login_button_label": "Log in", "items": [] },
      "hero": { "title": "Elevating Clinical Skills", "highlight": "Saving Lives", "description": "Clinical mentorship.", "image_url": "/uploads/hero.png", "image_alt": "Midwives", "login_button_label": "Log in", "explore_button_label": "Explore" },
      "how_it_works": { "eyebrow": "Workflow", "title": "How it works", "highlight": "Together", "description": "A shared learning journey.", "cards": [] },
      "news_section": {
        "enabled": true,
        "title": "Latest news",
        "highlight": "from CBCM",
        "description": "Platform updates.",
        "items": [{
          "id": "story-1",
          "title": "A platform update",
          "summary": "A short story summary.",
          "content": "The full story content.",
          "cover_image_url": "/uploads/story.png",
          "category": "Updates",
          "published_at": "2026-12-22T09:00:00.000Z"
        }]
      },
      "roles": { "eyebrow": "Roles", "title": "A platform", "highlight": "for everyone", "description": "Tools for every user.", "cards": [] },
      "impact": { "eyebrow": "Impact", "title": "Better outcomes", "description": "Building clinical capacity.", "stats": [], "cta": { "eyebrow": "Join us", "title": "Get started", "description": "Sign in to continue.", "button_label": "Log in" } },
      "footer": { "logo_url": "", "logo_alt": "CBCM", "brand_label": "CBCM", "tagline": "Clinical mentorship.", "login_link_label": "Log in", "links": [], "copyright": "© CBCM", "legal_note": "" }
    },
    "updated_at": "2026-12-22T09:00:00.000Z"
  }
}
```

Invalid types, unsupported keys, and invalid image/link URLs return the standard `VALIDATION_ERROR` envelope. Apply database changes with `npm run migrate`; the landing-page consolidation migration transfers existing saved content into a protected configuration record in the News table and adds the required News columns.

### News

- `GET /api/v1/news/landing-page` returns all landing-page sections and current published News articles in `news_section.items`.
- `GET /api/v1/news/admin/landing-page` and `PATCH /api/v1/news/admin/landing-page` let Super Admins manage landing-page content. PATCH merges objects and replaces supplied arrays.
- Existing `GET /api/v1/news` and `GET /api/v1/news/:idOrSlug` endpoints return published standalone article records for API compatibility.
- `GET /api/v1/news/admin`, `POST /api/v1/news`, `PATCH /api/v1/news/:id`, and `DELETE /api/v1/news/:id` require authentication and the existing system administrator role.
- Create, edit, publish/unpublish, and delete landing-page news stories using the existing News CRUD endpoints above. Only currently published articles appear in the public landing page; drafts and future-scheduled articles remain hidden.

### Device Tokens

- `POST /api/v1/devices/fcm-token` - Register or update the authenticated user's FCM token
- `DELETE /api/v1/devices/fcm-token` - Remove an FCM token owned by the authenticated user

Both endpoints require a bearer access token. The user ID is taken from the authenticated session; token values are never returned.

```bash
curl -X POST http://localhost:5000/api/v1/devices/fcm-token \
  -H "Authorization: Bearer <access-token>" \
  -H "Content-Type: application/json" \
  -d '{"fcm_token":"<fcm-registration-token>","device_type":"ANDROID"}'
```

```json
{"success":true,"data":{"registered":true}}
```

Send `previous_fcm_token` with a new token when rotating a token. Delete a token with `DELETE /api/v1/devices/fcm-token` and a JSON body containing `fcm_token`.

### Learning Base
- `GET /api/v1/learning/modules` - List learning modules
- `POST /api/v1/learning/modules` - Create learning module (System Admin only)
- `GET /api/v1/learning/modules/:id` - Get module details
- `PATCH /api/v1/learning/modules/:id` - Partially update module (Admins only)
- `PUT /api/v1/learning/modules/:id` - Replace module (Admins only)
- `DELETE /api/v1/learning/modules/:id` - Delete module (Admins only)
- `GET /api/v1/learning/modules/:moduleId/mentor-permissions` - List mentor module permissions (System Admin and Facility Admin)
- `POST /api/v1/learning/modules/:moduleId/mentor-permissions` - Grant mentor module access, including resource viewing and material assignment (Facility Admin only, within their facility)
- `DELETE /api/v1/learning/modules/:moduleId/mentor-permissions/:mentorId` - Revoke mentor module access (Facility Admin only, within their facility)
- `GET /api/v1/learning/mentees/:menteeId/modules` - List modules assigned to mentee
- `POST /api/v1/learning/modules/:moduleId/assignments` - Assign a whole module to an assigned mentee (Mentors only)
- `DELETE /api/v1/learning/modules/:moduleId/mentees/:menteeId/assignment` - Revoke a whole-module assignment (Assigned mentor only)
- `GET /api/v1/learning/my/modules` - List modules for authenticated mentee
- `GET /api/v1/learning/my/modules/:moduleId` - Get mentee module progress
- `GET /api/v1/learning/my/modules/:moduleId/progress` - Get Resource-based progress for a mentorship cycle (`cycleId` required if multiple valid contexts exist)
- `GET /api/v1/learning/my/modules/:moduleId/resources/progress` - Get required Resource progress for a mentorship cycle
- `POST /api/v1/learning/my/modules/:moduleId/confirm-completion` - Confirm module completion
- `POST /api/v1/learning/modules/:moduleId/resources/:resourceId/assignments` - Assign an individual resource to a mentee (Mentors only)
- `GET /api/v1/learning/modules/:moduleId/resources/:resourceId/assignments` - List resource assignment history and progress (Mentors only)
- `GET /api/v1/learning/mentees/:menteeId/resources` - List a mentee's resource assignments (Assigned mentor only)
- `POST /api/v1/learning/resource-assignments/:assignmentId/revoke` - Revoke an individual resource assignment
- `POST /api/v1/learning/questions/:questionId/options` - Add option to question (Admins only)
- `PUT /api/v1/learning/questions/:questionId/options/:optionId` - Update option (Admins only)
- `DELETE /api/v1/learning/questions/:questionId/options/:optionId` - Delete option (Admins only)

## Deployment to Render

### Environment Variables on Render

Set these in your Render dashboard:

```
NODE_ENV=production
PORT=5000
DATABASE_URL=<your-database-url>
JWT_ACCESS_SECRET=<32+ character secret>
JWT_REFRESH_SECRET=<32+ character secret>
JWT_ACCESS_EXPIRES_IN=15m
JWT_REFRESH_EXPIRES_IN=30d
PASSWORD_RESET_EXPIRES_IN=1h
FRONTEND_URL=<your-frontend-url>
CORS_ORIGIN=*
FIREBASE_SERVICE_ACCOUNT_JSON=<service-account-json-from-secret-manager>
FIREBASE_PROJECT_ID=<firebase-project-id>
```

FCM is optional. Configure the service-account JSON as a protected secret, or configure Google Application Default Credentials via `GOOGLE_APPLICATION_CREDENTIALS`; never commit Firebase credentials. The new user-device migration is not run automatically and must be applied through the approved database migration process before using these endpoints.

### Build Command on Render

```
npm install
```

Apply database migrations separately through the approved migration process; do not include migration execution in the build or start command.

### Start Command

```
node src/server.js
```

### Build Command
```
npm install
```

### Start Command
```
node src/server.js
```

### Post-Deploy Hook (Optional but Recommended)

Add a post-deploy hook to seed the admin user:

```bash
npm run seed:production
```

This ensures the admin user exists after every deployment.

## Important Security Notes

1. **Change default admin password immediately** - The default password `Admin@123` is in the migration file for initial setup. Change it on first login.
2. **For production deployments** - Consider modifying the migration file with a custom password before first deployment, or change it immediately after login.
3. **Use strong secrets** - JWT secrets should be at least 32 characters
4. **Environment variables** - Never commit `.env` file to version control
5. **Database URL** - Use a secure connection string in production
6. **CORS** - Restrict `CORS_ORIGIN` to your frontend domain in production
7. **Password change required** - The seeded admin user must change password on first login (`must_change_password: true`)

## Testing

### Login Test

```bash
curl -X POST http://localhost:5000/api/v1/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"admin@cbcm.org","password":"Admin@123"}'
```

### Health Check

```bash
curl http://localhost:5000/
```

## Troubleshooting

### Login fails with "INVALID_CREDENTIALS"

- Ensure you've run database migrations: `npm run migrate`
- Check the email and password are correct (admin@cbcm.org / Admin@123)
- Verify the database connection is working
- Check if the admin user exists in the database

### Database connection errors

- Check your `DATABASE_URL` is correct
- Ensure the database server is accessible
- Verify SSL settings if using PostgreSQL

### JWT errors

- Ensure `JWT_ACCESS_SECRET` is at least 32 characters
- Check the secret matches between deployments
- Verify the token hasn't expired

## Project Structure

```
cbcm-backend/
├── src/
│   ├── config/          # Configuration files
│   ├── controllers/     # Route controllers
│   ├── database/        # Database connection and seeders
│   ├── enums/           # Enum definitions
│   ├── errors/          # Custom error classes
│   ├── middlewares/     # Express middlewares
│   ├── models/          # Sequelize models
│   ├── repositories/    # Data access layer
│   ├── routes/          # API routes
│   ├── services/        # Business logic
│   ├── utils/           # Utility functions
│   ├── validators/      # Request validators
│   ├── app.js           # Express app setup
│   └── server.js        # Server entry point
├── scripts/             # Utility scripts
├── tests/               # Test files
└── package.json
```

## License

ISC
