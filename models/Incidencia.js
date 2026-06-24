

class Incidencia {
    constructor(id, titulo, categoria, area, descripcion, creadorNombre, creadorCorreo, estado, fecha, prioridad = 'Media', foto = null, sede = 'Sede Puerto Montt') {
        this.id = id;
        this.titulo = titulo;
        this.categoria = categoria;
        this.area = area;
        this.descripcion = descripcion;
        this.creadorNombre = creadorNombre;
        this.creadorCorreo = creadorCorreo;
        this.estado = estado;
        this.fecha = fecha;
        this.prioridad = prioridad;
        this.foto = foto;
        this.sede = sede;
    }

    // PATRÓN DE DISEÑO: Factory Method
    static crearNueva(titulo, categoria, area, descripcion, creadorNombre, creadorCorreo, prioridad, foto, sede) {
        const opcionesFecha = {
            day: '2-digit',
            month: '2-digit',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            timeZone: 'America/Santiago'
        };
        
        // Formatear la fecha actual al formato de Chile (dd/mm/aaaa, hh:mm:ss)
        const fechaChile = new Date().toLocaleString('es-CL', opcionesFecha);
        const estadoPorDefecto = 'Pendiente';

        return new Incidencia(
            null, // El ID se autogenerará en la base de datos
            titulo,
            categoria,
            area,
            descripcion,
            creadorNombre,
            creadorCorreo,
            estadoPorDefecto,
            fechaChile,
            prioridad,
            foto,
            sede
        );
    }
}

module.exports = Incidencia;
