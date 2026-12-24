CREATE TABLE IF NOT EXISTS project_library (
  id INTEGER PRIMARY KEY NOT NULL CHECK (id BETWEEN 1 AND 9007199254740991),
  product TEXT NOT NULL,
  section TEXT NOT NULL,
  source TEXT NOT NULL,
  path TEXT NOT NULL,
  title TEXT NOT NULL,
  digest TEXT NOT NULL CHECK (length(digest) = 64 AND digest NOT GLOB '*[^0-9a-f]*'),
  format TEXT NOT NULL CHECK (format IN ('text', 'json', 'binary')),
  content BLOB NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS library_section ON project_library(product, section, id);
CREATE INDEX IF NOT EXISTS library_product ON project_library(product, id);
