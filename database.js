const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const bcrypt = require('bcryptjs');

class DatabaseConnection {
    constructor() {
        // Implementación del Patrón de Diseño: Singleton
        // Si ya existe una instancia creada, retornamos la misma para no duplicar conexiones.
        if (DatabaseConnection.instance) {
            return DatabaseConnection.instance;
        }

        const dbPath = path.resolve(__dirname, 'universidad.db');
        
        // Creamos (o cargamos) el archivo de base de datos SQLite3
        this.db = new sqlite3.Database(dbPath, (err) => {
            if (err) {
                console.error("❌ Error al conectar con SQLite:", err.message);
            } else {
                console.log("🔌 Conectado exitosamente a SQLite en:", dbPath);
                this.inicializarTablasYSemillas();
            }
        });

        // Guardamos la referencia única de la conexión
        DatabaseConnection.instance = this;
    }

    // Método estático para acceder a la conexión única (Singleton)
    static getInstance() {
        if (!DatabaseConnection.instance) {
            DatabaseConnection.instance = new DatabaseConnection();
        }
        return DatabaseConnection.instance;
    }

    // Crea las tablas y siembra datos iniciales
    inicializarTablasYSemillas() {
        this.db.serialize(() => {
            // Tabla de Usuarios
            this.db.run(`
                CREATE TABLE IF NOT EXISTS usuarios (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    nombre TEXT NOT NULL,
                    correo TEXT UNIQUE NOT NULL,
                    contrasena TEXT NOT NULL,
                    rol TEXT NOT NULL,
                    sede TEXT
                )
            `, (err) => {
                if (!err) {
                    this.db.all("PRAGMA table_info(usuarios)", (err, columns) => {
                        if (!err && columns) {
                            const tieneSede = columns.some(col => col.name === 'sede');
                            if (!tieneSede) {
                                this.db.run("ALTER TABLE usuarios ADD COLUMN sede TEXT");
                            }
                        }
                    });
                }
            });

            // Tabla de Sedes
            this.db.run(`
                CREATE TABLE IF NOT EXISTS sedes (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    nombre TEXT NOT NULL,
                    ciudad TEXT NOT NULL,
                    direccion TEXT NOT NULL
                )
            `);

            // Tabla de Categorías (Infraestructura, etc.)
            this.db.run(`
                CREATE TABLE IF NOT EXISTS categorias (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    nombre TEXT UNIQUE NOT NULL
                )
            `);

            // Tabla de Áreas de la U (Casino, etc.)
            this.db.run(`
                CREATE TABLE IF NOT EXISTS areas (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    nombre TEXT NOT NULL,
                    sede_nombre TEXT
                )
            `, (err) => {
                if (!err) {
                    this.db.all("PRAGMA table_info(areas)", (err, columns) => {
                        if (!err && columns) {
                            const tieneSede = columns.some(col => col.name === 'sede_nombre');
                            if (!tieneSede) {
                                this.db.run("ALTER TABLE areas ADD COLUMN sede_nombre TEXT");
                            }
                        }
                    });
                }
            });

            // Tabla de Incidencias reportadas
            this.db.run(`
                CREATE TABLE IF NOT EXISTS incidencias (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    titulo TEXT NOT NULL,
                    categoria TEXT NOT NULL,
                    area TEXT NOT NULL,
                    descripcion TEXT NOT NULL,
                    creadorNombre TEXT NOT NULL,
                    creadorCorreo TEXT NOT NULL,
                    estado TEXT NOT NULL DEFAULT 'Pendiente',
                    fecha TEXT NOT NULL,
                    prioridad TEXT NOT NULL DEFAULT 'Media',
                    foto TEXT,
                    comentario_cierre TEXT,
                    resuelto_por TEXT
                )
            `, (err) => {
                if (err) {
                    console.error("❌ Error al crear tabla de incidencias:", err.message);
                } else {
                    // Migraciones automáticas simples si la tabla ya existía sin columnas nuevas
                    this.db.all("PRAGMA table_info(incidencias)", (err, columns) => {
                        if (!err && columns) {
                            const tienePrioridad = columns.some(col => col.name === 'prioridad');
                            const tieneFoto = columns.some(col => col.name === 'foto');
                            const tieneComentario = columns.some(col => col.name === 'comentario_cierre');
                            const tieneResueltoPor = columns.some(col => col.name === 'resuelto_por');
                            const tieneSede = columns.some(col => col.name === 'sede');

                            if (!tienePrioridad) {
                                this.db.run("ALTER TABLE incidencias ADD COLUMN prioridad TEXT DEFAULT 'Media'");
                            }
                            if (!tieneFoto) {
                                this.db.run("ALTER TABLE incidencias ADD COLUMN foto TEXT");
                            }
                            if (!tieneComentario) {
                                this.db.run("ALTER TABLE incidencias ADD COLUMN comentario_cierre TEXT");
                            }
                            if (!tieneResueltoPor) {
                                this.db.run("ALTER TABLE incidencias ADD COLUMN resuelto_por TEXT");
                            }
                            if (!tieneSede) {
                                this.db.run("ALTER TABLE incidencias ADD COLUMN sede TEXT DEFAULT 'Sede Puerto Montt'");
                            }
                        }
                        // Inicializar historial de cambios
                        this.crearTablaHistorialYSembrar();
                    });
                }
            });
        });
    }

    // Crea la tabla para la línea de tiempo de cambios de estado
    crearTablaHistorialYSembrar() {
        this.db.run(`
            CREATE TABLE IF NOT EXISTS historial_cambios (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                incidencia_id INTEGER NOT NULL,
                estado_anterior TEXT,
                estado_nuevo TEXT NOT NULL,
                fecha TEXT NOT NULL,
                usuario_nombre TEXT NOT NULL,
                comentario TEXT,
                FOREIGN KEY(incidencia_id) REFERENCES incidencias(id) ON DELETE CASCADE
            )
        `, (err) => {
            if (err) {
                console.error("❌ Error al crear tabla historial_cambios:", err.message);
            } else {
                this.sembrarHistorialExistente();
            }
        });
    }

    // Genera registros de historial para reportes que ya estaban en la base de datos
    async sembrarHistorialExistente() {
        try {
            const countHistorial = await this.get("SELECT COUNT(*) as count FROM historial_cambios");
            if (countHistorial.count === 0) {
                const incidencias = await this.all("SELECT * FROM incidencias");
                if (incidencias.length > 0) {
                    const stmt = this.db.prepare(`
                        INSERT INTO historial_cambios (incidencia_id, estado_anterior, estado_nuevo, fecha, usuario_nombre, comentario)
                        VALUES (?, ?, ?, ?, ?, ?)
                    `);
                    
                    for (const inc of incidencias) {
                        stmt.run(inc.id, null, 'Pendiente', inc.fecha, inc.creadorNombre, 'Reporte de incidencia registrado en el sistema.');
                        
                        if (inc.estado === 'En Proceso') {
                            stmt.run(inc.id, 'Pendiente', 'En Proceso', inc.fecha, 'Soporte Sede', 'La incidencia fue tomada en revisión por el personal de soporte.');
                        } else if (inc.estado === 'Resuelto') {
                            stmt.run(inc.id, 'Pendiente', 'En Proceso', inc.fecha, inc.resuelto_por || 'Soporte Sede', 'La incidencia fue tomada en revisión por el personal de soporte.');
                            stmt.run(inc.id, 'En Proceso', 'Resuelto', inc.fecha, inc.resuelto_por || 'Soporte Sede', inc.comentario_cierre || 'Se resolvió la incidencia.');
                        }
                    }
                    stmt.finalize();
                }
            }
            this.sembrarDatos();
        } catch (error) {
            console.error("❌ Error al sembrar historial:", error.message);
        }
    }

    // Siembra datos base (usuarios y catálogos) si la BD está limpia
    async sembrarDatos() {
        try {
            const countUsuarios = await this.get("SELECT COUNT(*) as count FROM usuarios");
            if (countUsuarios.count === 0) {
                const hash123 = bcrypt.hashSync('123', 10);
                const stmt = this.db.prepare("INSERT INTO usuarios (nombre, correo, contrasena, rol, sede) VALUES (?, ?, ?, ?, ?)");
                stmt.run("Héctor Marín", "admin@ulagos.cl", hash123, "superadmin", null);
                stmt.run("Soporte Sede", "soporte@ulagos.cl", hash123, "funcionario", "Sede Puerto Montt");
                stmt.run("Diego Estudiante", "hector@alumnos.ulagos.cl", hash123, "estudiante", null);
                stmt.finalize();
            } else {
                // Actualizar funcionario existente si tiene la sede vacía para evitar errores
                await this.run("UPDATE usuarios SET sede = 'Sede Puerto Montt' WHERE correo = 'soporte@ulagos.cl' AND (sede IS NULL OR sede = '')");
            }

            const countCategorias = await this.get("SELECT COUNT(*) as count FROM categorias");
            if (countCategorias.count === 0) {
                const stmt = this.db.prepare("INSERT INTO categorias (nombre) VALUES (?)");
                stmt.run("Infraestructura");
                stmt.run("Soporte Tecnológico");
                stmt.finalize();
            }

            const countAreas = await this.get("SELECT COUNT(*) as count FROM areas");
            if (countAreas.count === 0) {
                const stmt = this.db.prepare("INSERT INTO areas (nombre, sede_nombre) VALUES (?, ?)");
                // Puerto Montt
                stmt.run("Pabellón A (Salas)", "Sede Puerto Montt");
                stmt.run("Pabellón B (Laboratorios)", "Sede Puerto Montt");
                stmt.run("Casino", "Sede Puerto Montt");
                // Osorno
                stmt.run("Gimnasio Principal", "Sede Osorno");
                stmt.run("Biblioteca Central", "Sede Osorno");
                stmt.run("Edificio Administrativo", "Sede Osorno");
                // Castro
                stmt.run("Auditorio Chiloé", "Sede Castro");
                stmt.run("Sala de Cómputo", "Sede Castro");
                stmt.run("Patio Techado", "Sede Castro");
                stmt.finalize();
            } else {
                // Si ya existen áreas pero tienen sede_nombre en NULL, les asignamos la sede por defecto Puerto Montt
                await this.run("UPDATE areas SET sede_nombre = 'Sede Puerto Montt' WHERE sede_nombre IS NULL OR sede_nombre = ''");
            }

            const countSedes = await this.get("SELECT COUNT(*) as count FROM sedes");
            if (countSedes.count === 0) {
                const stmt = this.db.prepare("INSERT INTO sedes (nombre, ciudad, direccion) VALUES (?, ?, ?)");
                stmt.run("Sede Puerto Montt", "Puerto Montt", "Camino a Chinquihue Km. 6");
                stmt.run("Sede Osorno", "Osorno", "Avenida Fuchslocher 1305");
                stmt.run("Sede Castro", "Castro", "Uribe 360");
                stmt.finalize();
            }
        } catch (error) {
            console.error("❌ Error al sembrar datos base:", error.message);
        }
    }

    // Promesas sencillas para hacer consultas en app.js sin callbacks anidados
    run(sql, params = []) {
        return new Promise((resolve, reject) => {
            this.db.run(sql, params, function (err) {
                if (err) reject(err);
                else resolve({ lastID: this.lastID, changes: this.changes });
            });
        });
    }

    get(sql, params = []) {
        return new Promise((resolve, reject) => {
            this.db.get(sql, params, (err, row) => {
                if (err) reject(err);
                else resolve(row);
            });
        });
    }

    all(sql, params = []) {
        return new Promise((resolve, reject) => {
            this.db.all(sql, params, (err, rows) => {
                if (err) reject(err);
                else resolve(rows);
            });
        });
    }
}

module.exports = DatabaseConnection;
