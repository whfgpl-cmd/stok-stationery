CREATE TABLE barang (id INTEGER PRIMARY KEY AUTOINCREMENT, nama TEXT NOT NULL, kategori TEXT NOT NULL, satuan TEXT NOT NULL, ket TEXT NOT NULL DEFAULT '', varian TEXT NOT NULL DEFAULT '', pecahan INTEGER NOT NULL DEFAULT 0, urutan INTEGER NOT NULL, aktif INTEGER NOT NULL DEFAULT 1);
CREATE TABLE opname (id INTEGER PRIMARY KEY AUTOINCREMENT, tanggal TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'draft');
CREATE TABLE opname_detail (opname_id INTEGER NOT NULL, barang_id INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'belum', nilai TEXT, PRIMARY KEY (opname_id, barang_id), FOREIGN KEY (opname_id) REFERENCES opname(id), FOREIGN KEY (barang_id) REFERENCES barang(id));
CREATE INDEX idx_detail_barang ON opname_detail(barang_id);
CREATE INDEX idx_opname_status ON opname(status);