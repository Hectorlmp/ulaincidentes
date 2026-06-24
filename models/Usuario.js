

class Usuario {
    constructor(id, nombre, correo, contrasena, rol, sede = null) {
        this.id = id;
        this.nombre = nombre;
        this.correo = correo;
        this.contrasena = contrasena;
        this.rol = rol; // Roles: 'superadmin', 'funcionario' o 'estudiante'
        this.sede = sede;
    }

    // Valida si el correo tiene la extensión oficial de la universidad
    esCorreoValido() {
        if (!this.correo) return false;
        return this.correo.endsWith('@ulagos.cl') || this.correo.endsWith('@alumnos.ulagos.cl');
    }
}

module.exports = Usuario;
