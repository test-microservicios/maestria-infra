-- maestria-infra / postgres / init
--
-- First-boot init for the shared PostgreSQL 15 instance.
--
-- Provisions the per-service databases the polyrepo services connect to:
--   * maestria_catalog     — owned by maestria-catalog-service
--   * maestria_enrollment  — owned by maestria-enrollment-service
--   * maestria_sales       — owned by maestria-sales-service
--
-- This file runs automatically via docker-entrypoint-initdb.d on the
-- first time the postgres volume is created. Re-running this against an
-- existing volume is a no-op for already-provisioned databases.
--
-- user-service intentionally has NO database here. Per the
-- `infra-composition` spec, user-service retains its JSON persistence
-- model in this change; the platform MAY provision a slot for it later.

CREATE DATABASE maestria_catalog;
CREATE DATABASE maestria_enrollment;
CREATE DATABASE maestria_sales;

-- The default role created by the postgres image is `${POSTGRES_USER}`
-- (udemy_admin). Grant it DDL rights on the new databases so each
-- service's `npx prisma db push` works out of the box. We grant on
-- the public schema of each database explicitly.
\c maestria_catalog
GRANT ALL ON SCHEMA public TO udemy_admin;
ALTER SCHEMA public OWNER TO udemy_admin;

\c maestria_enrollment
GRANT ALL ON SCHEMA public TO udemy_admin;
ALTER SCHEMA public OWNER TO udemy_admin;

\c maestria_sales
GRANT ALL ON SCHEMA public TO udemy_admin;
ALTER SCHEMA public OWNER TO udemy_admin;
