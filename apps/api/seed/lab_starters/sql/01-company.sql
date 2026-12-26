-- A small company database. Works in PostgreSQL, MariaDB and SQLite.
-- In MariaDB, first run:  CREATE DATABASE company;  and choose it in the explorer.
CREATE TABLE departments (
  id INTEGER PRIMARY KEY,
  name VARCHAR(60) NOT NULL,
  city VARCHAR(60) NOT NULL
);

CREATE TABLE employees (
  id INTEGER PRIMARY KEY,
  name VARCHAR(80) NOT NULL,
  department_id INTEGER NOT NULL,
  salary DECIMAL(10, 2) NOT NULL,
  joined DATE NOT NULL,
  FOREIGN KEY (department_id) REFERENCES departments (id)
);

INSERT INTO departments VALUES
  (1, 'Engineering', 'Chennai'),
  (2, 'Sales', 'Coimbatore'),
  (3, 'Support', 'Madurai');

INSERT INTO employees VALUES
  (1, 'Kavya', 1, 74000, '2023-06-12'),
  (2, 'Ishaan', 2, 60000, '2024-01-08'),
  (3, 'Mira', 1, 85000, '2022-03-21'),
  (4, 'Dev', 3, 48000, '2025-02-17');
