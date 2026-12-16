INSERT INTO "vitrina" ("id", "slug", "title", "address", "note") VALUES (gen_random_uuid()::text, 'kollekciya-iosifa-abramova', 'Коллекция киёв Иосифа Абрамова', '', '') ON CONFLICT DO NOTHING;
