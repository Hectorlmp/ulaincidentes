

const express = require('express');
const session = require('express-session');
const path = require('path');
const multer = require('multer');
const fs = require('fs');
const bcrypt = require('bcryptjs');

// Singleton de conexión a base de datos
const DatabaseConnection = require('./database');
const db = DatabaseConnection.getInstance();

// Clases de modelo para POO
const Usuario = require('./models/Usuario');
const Incidencia = require('./models/Incidencia');

const app = express();
const PORT = process.env.PORT || 3000;

// Configuración de EJS
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

// Servir archivos estáticos
app.use(express.static(path.join(__dirname, 'public')));

// Middleware para leer datos de formularios
app.use(express.urlencoded({ extended: true }));

// Configuración de Sesiones
app.use(session({
    secret: 'clave-secreta-ulagos-puerto-montt-2026',
    resave: false,
    saveUninitialized: false,
    cookie: { maxAge: 1000 * 60 * 60 } // Expiración en 1 hora
}));


const uploadDir = path.join(__dirname, 'public', 'uploads');

if (!fs.existsSync(uploadDir)) {
    fs.mkdirSync(uploadDir, { recursive: true });
}

// Configuración de almacenamiento
const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        cb(null, uploadDir);
    },
    filename: (req, file, cb) => {
        // Renombrar archivo para evitar duplicados
        const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
        cb(null, uniqueSuffix + path.extname(file.originalname).toLowerCase());
    }
});

const upload = multer({
    storage: storage,
    limits: { fileSize: 5 * 1024 * 1024 },
    fileFilter: (req, file, cb) => {
        const tiposPermitidos = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/gif'];
        if (tiposPermitidos.includes(file.mimetype)) {
            cb(null, true);
        } else {
            cb(new Error('Formato inválido: Solo se permiten imágenes (PNG, JPG, JPEG, WEBP, GIF).'));
        }
    }
});

// Para obligar a estar logueado
function requireLogin(req, res, next) {
    if (!req.session.usuario) {
        return res.redirect('/login');
    }
    next();
}

// Para validar que sea un Estudiante
function requireEstudiante(req, res, next) {
    if (!req.session.usuario) {
        return res.redirect('/login');
    }
    if (req.session.usuario.rol !== 'estudiante') {
        req.session.errorMsg = 'Acceso denegado: Se requiere rol de Estudiante.';
        return res.redirect('/dashboard');
    }
    next();
}

// Para validar que sea Funcionario o SuperAdmin
function requirePersonal(req, res, next) {
    if (!req.session.usuario) {
        return res.redirect('/login');
    }
    const rol = req.session.usuario.rol;
    if (rol !== 'funcionario' && rol !== 'superadmin') {
        req.session.errorMsg = 'Acceso denegado: No tienes permisos de gestión.';
        return res.redirect('/dashboard');
    }
    next();
}

// Para validar que sea SuperAdmin
function requireSuperAdmin(req, res, next) {
    if (!req.session.usuario) {
        return res.redirect('/login');
    }
    if (req.session.usuario.rol !== 'superadmin') {
        req.session.errorMsg = 'Acceso denegado: Se requieren permisos de SuperAdmin.';
        return res.redirect('/dashboard');
    }
    next();
}


app.get('/', (req, res) => {
    res.redirect('/dashboard');
});

app.get('/login', (req, res) => {
    if (req.session.usuario) {
        return res.redirect('/dashboard');
    }
    res.render('login', { error: null });
});

app.post('/login', async (req, res) => {
    const { correo, contrasena } = req.body;

    try {
        const userRow = await db.get("SELECT * FROM usuarios WHERE correo = ?", [correo]);

        if (userRow) {
            let esValido = false;
            // Verificar si la contraseña almacenada está hasheada (empieza por $2a$ o $2b$)
            if (userRow.contrasena && (userRow.contrasena.startsWith('$2a$') || userRow.contrasena.startsWith('$2b$'))) {
                esValido = bcrypt.compareSync(contrasena, userRow.contrasena);
            } else {
                // Fallback para texto plano
                esValido = (contrasena === userRow.contrasena);
                if (esValido) {
                    // Migración transparente a hash
                    const hash = bcrypt.hashSync(contrasena, 10);
                    await db.run("UPDATE usuarios SET contrasena = ? WHERE id = ?", [hash, userRow.id]).catch(err => {});
                }
            }

            if (esValido) {
                const usuarioActivo = new Usuario(
                    userRow.id,
                    userRow.nombre,
                    userRow.correo,
                    userRow.contrasena,
                    userRow.rol,
                    userRow.sede
                );

                req.session.usuario = {
                    id: usuarioActivo.id,
                    nombre: usuarioActivo.nombre,
                    correo: usuarioActivo.correo,
                    rol: usuarioActivo.rol,
                    sede: usuarioActivo.sede
                };

                return res.redirect('/dashboard');
            }
        }
        return res.render('login', { error: 'Credenciales incorrectas o usuario no registrado.' });
    } catch (error) {
        console.error("Error en Login:", error.message);
        return res.render('login', { error: 'Ocurrió un error interno en el servidor.' });
    }
});

app.get('/logout', (req, res) => {
    req.session.destroy((err) => {
        if (err) {
            console.error("Error al cerrar sesión:", err.message);
        }
        res.redirect('/login');
    });
});

app.get('/dashboard', requireLogin, (req, res) => {
    const rol = req.session.usuario.rol;
    
    if (rol === 'superadmin' || rol === 'funcionario') {
        res.redirect('/admin/dashboard');
    } else if (rol === 'estudiante') {
        res.redirect('/estudiante/dashboard');
    } else {
        res.redirect('/login');
    }
});


app.get('/estudiante/dashboard', requireEstudiante, async (req, res) => {
    try {
        const usuario = req.session.usuario;

        const categorias = await db.all("SELECT * FROM categorias ORDER BY nombre ASC");
        const areas = await db.all("SELECT * FROM areas ORDER BY nombre ASC");
        const sedes = await db.all("SELECT * FROM sedes ORDER BY nombre ASC");

        const incidenciasRows = await db.all(
            "SELECT * FROM incidencias WHERE creadorCorreo = ? ORDER BY id DESC", 
            [usuario.correo]
        );

        // Obtener el historial de cambios de todas las incidencias de este alumno
        const historialRows = await db.all(
            `SELECT h.* FROM historial_cambios h 
             JOIN incidencias i ON h.incidencia_id = i.id 
             WHERE i.creadorCorreo = ? 
             ORDER BY h.id ASC`,
            [usuario.correo]
        );

        // Mensajes flash
        const successMsg = req.session.successMsg || null;
        const errorMsg = req.session.errorMsg || null;
        req.session.successMsg = null;
        req.session.errorMsg = null;

        res.render('estudiante_dashboard', {
            usuario,
            categorias,
            areas,
            sedes,
            incidencias: incidenciasRows,
            historial: historialRows, // Enviamos el historial a EJS
            successMsg,
            errorMsg
        });
    } catch (error) {
        console.error("Error al cargar portal de estudiante:", error.message);
        res.status(500).send("Error interno al cargar el portal de estudiante.");
    }
});

// Enviar reporte (Usa Multer para subir la foto)
app.post('/estudiante/incidencias', requireEstudiante, upload.single('foto'), async (req, res) => {
    const { titulo, categoria, area, descripcion, prioridad, sede } = req.body;
    const usuario = req.session.usuario;
    const fotoNombre = req.file ? req.file.filename : null;

    try {
        // PATRÓN FACTORY / CREATOR:
        // Instanciar reporte con prioridad, foto, fecha oficial y sede
        const nuevaIncidencia = Incidencia.crearNueva(
            titulo,
            categoria,
            area,
            descripcion,
            usuario.nombre,
            usuario.correo,
            prioridad,
            fotoNombre,
            sede
        );

        // Insertar reporte en la base de datos
        const insertResult = await db.run(
            `INSERT INTO incidencias (titulo, categoria, area, descripcion, creadorNombre, creadorCorreo, estado, fecha, prioridad, foto, sede) 
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
                nuevaIncidencia.titulo,
                nuevaIncidencia.categoria,
                nuevaIncidencia.area,
                nuevaIncidencia.descripcion,
                nuevaIncidencia.creadorNombre,
                nuevaIncidencia.creadorCorreo,
                nuevaIncidencia.estado,
                nuevaIncidencia.fecha,
                nuevaIncidencia.prioridad,
                nuevaIncidencia.foto,
                nuevaIncidencia.sede
            ]
        );

        // Registrar evento de creación en la tabla historial_cambios
        await db.run(
            `INSERT INTO historial_cambios (incidencia_id, estado_anterior, estado_nuevo, fecha, usuario_nombre, comentario)
             VALUES (?, NULL, 'Pendiente', ?, ?, 'Reporte de incidencia registrado en el sistema.')`,
            [insertResult.lastID, nuevaIncidencia.fecha, nuevaIncidencia.creadorNombre]
        );

        req.session.successMsg = "🎉 Reporte de incidencia registrado y enviado exitosamente.";
        res.redirect('/estudiante/dashboard');
    } catch (error) {
        console.error("Error al registrar incidencia en BD:", error.message);
        req.session.errorMsg = "Error interno al guardar la incidencia.";
        res.redirect('/estudiante/dashboard');
    }
});


app.get('/admin/dashboard', requirePersonal, async (req, res) => {
    try {
        const usuario = req.session.usuario;

        // Recuperar reportes (si es funcionario, filtrar por su sede asignada)
        let incidencias;
        if (usuario.rol === 'funcionario') {
            incidencias = await db.all("SELECT * FROM incidencias WHERE sede = ? ORDER BY id DESC", [usuario.sede]);
        } else {
            incidencias = await db.all("SELECT * FROM incidencias ORDER BY id DESC");
        }

        // Recuperar catálogos
        const categorias = await db.all("SELECT * FROM categorias ORDER BY nombre ASC");
        const areas = await db.all("SELECT * FROM areas ORDER BY nombre ASC");
        const sedes = await db.all("SELECT * FROM sedes ORDER BY nombre ASC");

        // Recuperar la lista de todos los usuarios registrados excluyendo estudiantes (solo superadmin y funcionario)
        const usuariosLista = await db.all("SELECT id, nombre, correo, rol, sede FROM usuarios WHERE rol IN ('superadmin', 'funcionario') ORDER BY id ASC");

        // CALCULO DINÁMICO DE MÉTRICAS (Filtrado por sede para funcionarios)
        let metricsRow;
        if (usuario.rol === 'funcionario') {
            metricsRow = await db.get(`
                SELECT 
                    COUNT(*) as total,
                    SUM(CASE WHEN estado = 'Pendiente' THEN 1 ELSE 0 END) as pendientes,
                    SUM(CASE WHEN estado = 'En Proceso' THEN 1 ELSE 0 END) as proceso,
                    SUM(CASE WHEN estado = 'Resuelto' THEN 1 ELSE 0 END) as resueltos
                FROM incidencias WHERE sede = ?
            `, [usuario.sede]);
        } else {
            metricsRow = await db.get(`
                SELECT 
                    COUNT(*) as total,
                    SUM(CASE WHEN estado = 'Pendiente' THEN 1 ELSE 0 END) as pendientes,
                    SUM(CASE WHEN estado = 'En Proceso' THEN 1 ELSE 0 END) as proceso,
                    SUM(CASE WHEN estado = 'Resuelto' THEN 1 ELSE 0 END) as resueltos
                FROM incidencias
            `);
        }

        const metrics = {
            total: metricsRow.total || 0,
            pendientes: metricsRow.pendientes || 0,
            proceso: metricsRow.proceso || 0,
            resueltos: metricsRow.resueltos || 0
        };

        // ANALÍTICAS DE FALLAS (Filtrados por sede para funcionarios)
        let areasStats, categoriasStats, prioridadesStats;
        if (usuario.rol === 'funcionario') {
            areasStats = await db.all(`
                SELECT area, COUNT(*) as count 
                FROM incidencias WHERE sede = ?
                GROUP BY area 
                ORDER BY count DESC
            `, [usuario.sede]);

            categoriasStats = await db.all(`
                SELECT categoria, COUNT(*) as count 
                FROM incidencias WHERE sede = ?
                GROUP BY categoria 
                ORDER BY count DESC
            `, [usuario.sede]);

            prioridadesStats = await db.all(`
                SELECT prioridad, COUNT(*) as count 
                FROM incidencias WHERE sede = ?
                GROUP BY prioridad
                ORDER BY count DESC
            `, [usuario.sede]);
        } else {
            areasStats = await db.all(`
                SELECT area, COUNT(*) as count 
                FROM incidencias 
                GROUP BY area 
                ORDER BY count DESC
            `);

            categoriasStats = await db.all(`
                SELECT categoria, COUNT(*) as count 
                FROM incidencias 
                GROUP BY categoria 
                ORDER BY count DESC
            `);

            prioridadesStats = await db.all(`
                SELECT prioridad, COUNT(*) as count 
                FROM incidencias 
                GROUP BY prioridad
                ORDER BY count DESC
            `);
        }

        // Obtener el historial (filtrado por sede para funcionarios)
        let historialRows;
        if (usuario.rol === 'funcionario') {
            historialRows = await db.all(`
                SELECT h.* FROM historial_cambios h
                JOIN incidencias i ON h.incidencia_id = i.id
                WHERE i.sede = ?
                ORDER BY h.id ASC
            `, [usuario.sede]);
        } else {
            historialRows = await db.all("SELECT * FROM historial_cambios ORDER BY id ASC");
        }

        // Capturar mensajes flash
        const errorMsg = req.session.errorMsg || null;
        const successMsg = req.session.successMsg || null;
        req.session.errorMsg = null;
        req.session.successMsg = null;

        res.render('admin_dashboard', {
            usuario,
            incidencias,
            categorias,
            areas,
            sedes,
            metrics, // Enviamos las métricas a EJS
            usuariosLista, // Enviamos los usuarios registrados
            areasStats,    // Estadísticas por ubicación
            categoriasStats, // Estadísticas por categoría
            prioridadesStats, // Estadísticas por prioridad
            historial: historialRows, // Enviamos el historial
            errorMsg,
            successMsg
        });
    } catch (error) {
        console.error("Error al cargar portal de administración:", error.message);
        res.status(500).send("Error interno del servidor al cargar el panel de administración.");
    }
});

// Endpoint API para que el panel de administración consulte si hay incidencias nuevas (polling)
app.get('/admin/incidencias/nuevas', requirePersonal, async (req, res) => {
    const ultimoId = parseInt(req.query.ultimoId) || 0;
    const usuario = req.session.usuario;
    try {
        let row;
        if (usuario.rol === 'funcionario') {
            row = await db.get("SELECT COUNT(*) as count, MAX(id) as maxId FROM incidencias WHERE id > ? AND sede = ?", [ultimoId, usuario.sede]);
        } else {
            row = await db.get("SELECT COUNT(*) as count, MAX(id) as maxId FROM incidencias WHERE id > ?", [ultimoId]);
        }
        res.json({
            nuevas: (row.count || 0) > 0,
            count: row.count || 0,
            maxId: row.maxId || ultimoId
        });
    } catch (error) {
        console.error("Error al consultar nuevas incidencias:", error.message);
        res.status(500).json({ error: "Error al consultar incidencias" });
    }
});

// Cambiar estado de una incidencia
app.post('/admin/incidencias/estado', requirePersonal, async (req, res) => {
    const { id, estado, comentario_cierre } = req.body;

    try {
        // 1. Obtener estado anterior
        const currentInc = await db.get("SELECT estado FROM incidencias WHERE id = ?", [id]);
        const estadoAnterior = currentInc ? currentInc.estado : 'Pendiente';

        // Si el estado realmente cambió
        if (estadoAnterior !== estado) {
            let comentarioLog = '';
            if (estado === 'Resuelto') {
                comentarioLog = comentario_cierre ? comentario_cierre.trim() : 'Se resolvió la incidencia y se dio cierre al reporte.';
            } else if (estado === 'En Proceso') {
                comentarioLog = 'La incidencia fue tomada en revisión por el personal de soporte.';
            } else {
                comentarioLog = 'Se ha reabierto la incidencia y vuelto a la bandeja de pendientes.';
            }

            const ahora = new Date();
            const fechaChile = ahora.toLocaleString('es-CL', { timeZone: 'America/Santiago' });
            const usuarioNombre = req.session.usuario.nombre;

            if (estado === 'Resuelto') {
                const comentario = comentario_cierre ? comentario_cierre.trim() : 'Resuelto por personal de soporte.';
                await db.run("UPDATE incidencias SET estado = ?, comentario_cierre = ?, resuelto_por = ? WHERE id = ?", [estado, comentario, usuarioNombre, id]);
            } else {
                await db.run("UPDATE incidencias SET estado = ?, comentario_cierre = NULL, resuelto_por = NULL WHERE id = ?", [estado, id]);
            }

            // Registrar la transición en historial_cambios
            await db.run(
                `INSERT INTO historial_cambios (incidencia_id, estado_anterior, estado_nuevo, fecha, usuario_nombre, comentario)
                 VALUES (?, ?, ?, ?, ?, ?)`,
                [id, estadoAnterior, estado, fechaChile, usuarioNombre, comentarioLog]
            );
        } else {
            // Si el estado es igual pero es Resuelto, tal vez solo actualizaron el comentario de cierre
            if (estado === 'Resuelto') {
                const comentario = comentario_cierre ? comentario_cierre.trim() : 'Resuelto por personal de soporte.';
                const usuarioNombre = req.session.usuario.nombre;
                await db.run("UPDATE incidencias SET comentario_cierre = ?, resuelto_por = ? WHERE id = ?", [comentario, usuarioNombre, id]);
                
                const ahora = new Date();
                const fechaChile = ahora.toLocaleString('es-CL', { timeZone: 'America/Santiago' });
                
                await db.run(
                    `INSERT INTO historial_cambios (incidencia_id, estado_anterior, estado_nuevo, fecha, usuario_nombre, comentario)
                     VALUES (?, 'Resuelto', 'Resuelto', ?, ?, ?)`,
                    [id, fechaChile, usuarioNombre, `Comentario de cierre actualizado: "${comentario}"`]
                );
            }
        }
        
        req.session.successMsg = `🔄 El estado de la incidencia #${String(id).padStart(3, '0')} se actualizó a '${estado}' correctamente.`;
        res.redirect('/admin/dashboard');
    } catch (error) {
        console.error("Error al actualizar estado de incidencia:", error.message);
        req.session.errorMsg = "No se pudo actualizar el estado de la incidencia.";
        res.redirect('/admin/dashboard');
    }
});


// Registrar cuentas manuales
app.post('/admin/usuarios', requireSuperAdmin, async (req, res) => {
    const { nombre, correo, contrasena, rol, sede } = req.body;
    const sedeAsignada = rol === 'funcionario' ? sede : null;
    const hashContrasena = bcrypt.hashSync(contrasena, 10);

    try {
        await db.run(
            "INSERT INTO usuarios (nombre, correo, contrasena, rol, sede) VALUES (?, ?, ?, ?, ?)",
            [nombre, correo, hashContrasena, rol, sedeAsignada]
        );
        req.session.successMsg = `👤 Usuario '${nombre}' (${rol}) creado exitosamente.`;
        res.redirect('/admin/dashboard');
    } catch (error) {
        console.error("Error al crear usuario:", error.message);
        if (error.message.includes("UNIQUE")) {
            req.session.errorMsg = "El correo electrónico ya se encuentra registrado.";
        } else {
            req.session.errorMsg = "Error interno al registrar el nuevo usuario.";
        }
        res.redirect('/admin/dashboard');
    }
});

// Eliminar Usuario
app.post('/admin/usuarios/delete', requireSuperAdmin, async (req, res) => {
    const { id } = req.body;
    const superadminId = req.session.usuario.id;

    if (parseInt(id) === superadminId) {
        req.session.errorMsg = "No puedes eliminar tu propia cuenta de SuperAdmin.";
        return res.redirect('/admin/dashboard');
    }

    try {
        await db.run("DELETE FROM usuarios WHERE id = ?", [id]);
        req.session.successMsg = "👤 Usuario eliminado exitosamente.";
        res.redirect('/admin/dashboard');
    } catch (error) {
        console.error("Error al eliminar usuario:", error.message);
        req.session.errorMsg = "Error al intentar eliminar el usuario.";
        res.redirect('/admin/dashboard');
    }
});

// Agregar Categoría
app.post('/admin/categorias', requireSuperAdmin, async (req, res) => {
    const { nombre } = req.body;

    try {
        await db.run("INSERT INTO categorias (nombre) VALUES (?)", [nombre.trim()]);
        req.session.successMsg = `🏷️ Categoría '${nombre}' añadida exitosamente.`;
        res.redirect('/admin/dashboard');
    } catch (error) {
        console.error("Error al agregar categoría:", error.message);
        req.session.errorMsg = "Error al registrar la categoría.";
        res.redirect('/admin/dashboard');
    }
});

// Eliminar Categoría
app.post('/admin/categorias/delete', requireSuperAdmin, async (req, res) => {
    const { id } = req.body;

    try {
        await db.run("DELETE FROM categorias WHERE id = ?", [id]);
        req.session.successMsg = "🏷️ Categoría eliminada.";
        res.redirect('/admin/dashboard');
    } catch (error) {
        console.error("Error al eliminar categoría:", error.message);
        req.session.errorMsg = "Error al eliminar la categoría.";
        res.redirect('/admin/dashboard');
    }
});

// Agregar Ubicación (Área)
app.post('/admin/areas', requireSuperAdmin, async (req, res) => {
    const { nombre, sede_nombre } = req.body;

    try {
        await db.run("INSERT INTO areas (nombre, sede_nombre) VALUES (?, ?)", [nombre.trim(), sede_nombre]);
        req.session.successMsg = `📍 Ubicación '${nombre}' añadida a '${sede_nombre}' exitosamente.`;
        res.redirect('/admin/dashboard');
    } catch (error) {
        console.error("Error al agregar área:", error.message);
        req.session.errorMsg = "Error al registrar la ubicación.";
        res.redirect('/admin/dashboard');
    }
});

// Editar Ubicación (Área)
app.post('/admin/areas/edit', requireSuperAdmin, async (req, res) => {
    const { id, nombre, sede_nombre } = req.body;

    try {
        await db.run("UPDATE areas SET nombre = ?, sede_nombre = ? WHERE id = ?", [nombre.trim(), sede_nombre, id]);
        req.session.successMsg = `📍 Ubicación '${nombre}' actualizada exitosamente.`;
        res.redirect('/admin/dashboard');
    } catch (error) {
        console.error("Error al editar área:", error.message);
        req.session.errorMsg = "Error al actualizar la ubicación.";
        res.redirect('/admin/dashboard');
    }
});

// Eliminar Ubicación (Área)
app.post('/admin/areas/delete', requireSuperAdmin, async (req, res) => {
    const { id } = req.body;

    try {
        await db.run("DELETE FROM areas WHERE id = ?", [id]);
        req.session.successMsg = "📍 Ubicación eliminada.";
        res.redirect('/admin/dashboard');
    } catch (error) {
        console.error("Error al eliminar área:", error.message);
        req.session.errorMsg = "Error al intentar eliminar la ubicación.";
        res.redirect('/admin/dashboard');
    }
});

// Agregar Sede
app.post('/admin/sedes', requireSuperAdmin, async (req, res) => {
    const { nombre, ciudad, direccion } = req.body;

    try {
        await db.run("INSERT INTO sedes (nombre, ciudad, direccion) VALUES (?, ?, ?)", [nombre.trim(), ciudad.trim(), direccion.trim()]);
        req.session.successMsg = `🏫 Sede '${nombre}' añadida exitosamente.`;
        res.redirect('/admin/dashboard');
    } catch (error) {
        console.error("Error al agregar sede:", error.message);
        req.session.errorMsg = "Error al registrar la sede.";
        res.redirect('/admin/dashboard');
    }
});

// Editar Sede
app.post('/admin/sedes/edit', requireSuperAdmin, async (req, res) => {
    const { id, nombre, ciudad, direccion } = req.body;

    try {
        await db.run("UPDATE sedes SET nombre = ?, ciudad = ?, direccion = ? WHERE id = ?", [nombre.trim(), ciudad.trim(), direccion.trim(), id]);
        req.session.successMsg = `🏫 Sede '${nombre}' actualizada exitosamente.`;
        res.redirect('/admin/dashboard');
    } catch (error) {
        console.error("Error al editar sede:", error.message);
        req.session.errorMsg = "Error al actualizar la sede.";
        res.redirect('/admin/dashboard');
    }
});

// Eliminar Sede
app.post('/admin/sedes/delete', requireSuperAdmin, async (req, res) => {
    const { id } = req.body;

    try {
        await db.run("DELETE FROM sedes WHERE id = ?", [id]);
        req.session.successMsg = "🏫 Sede eliminada.";
        res.redirect('/admin/dashboard');
    } catch (error) {
        console.error("Error al eliminar sede:", error.message);
        req.session.errorMsg = "Error al eliminar la sede.";
        res.redirect('/admin/dashboard');
    }
});

app.use((err, req, res, next) => {
    if (err) {
        console.error("Error detectado:", err.message);
        if (err instanceof multer.MulterError) {
            req.session.errorMsg = "La imagen supera el peso máximo permitido (5 MB).";
        } else {
            req.session.errorMsg = err.message || "Ocurrió un error en el servidor.";
        }
        return res.redirect('/dashboard');
    }
    next();
});

app.listen(PORT, () => {
    console.log(`🚀 Servidor en ejecución: http://localhost:${PORT}`);
    console.log(`💡 Entorno académico: Mejorando mi U - ULagos Sede Puerto Montt`);
});

