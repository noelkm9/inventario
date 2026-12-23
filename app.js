// Inventario Compartido v1.4 - trabajar en rama de pruebas
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.13.2/firebase-app.js';
import { getAuth, signInWithEmailAndPassword, signOut, onAuthStateChanged } from 'https://www.gstatic.com/firebasejs/10.13.2/firebase-auth.js';
import { getFirestore, collection, doc, getDocs, addDoc, query, orderBy, onSnapshot, deleteDoc, runTransaction } from 'https://www.gstatic.com/firebasejs/10.13.2/firebase-firestore.js';

const firebaseConfig = {
  apiKey: 'AIzaSyCt2saYt7SDEbxeS5u-8n44J0s9gISH95U',
  authDomain: 'inventario-5c79e.firebaseapp.com',
  projectId: 'inventario-5c79e',
  storageBucket: 'inventario-5c79e.firebasestorage.app',
  messagingSenderId: '761477959721',
  appId: '1:761477959721:web:1bb5e8cfce66bdd9be4c38'
};
const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
const ADMIN_EMAIL = 'leokum36@gmail.com';
const $ = (id) => document.getElementById(id);
const loginContainer = $('loginContainer');
const appContainer = $('appContainer');
const btnLogin = $('btnLogin');
const btnLogout = $('btnLogout');
const tablaInventario = $('tablaInventario');
const tablaHistorial = $('tablaHistorial');
const totalProductos = $('totalProductos');
const totalPiezas = $('totalPiezas');
const usuarioActual = $('usuarioActual');
const buscador = $('buscar');
const nombreInput = $('codigo'); // ID heredado: ahora significa nombre del producto
const categoriaInput = $('ubicacion'); // ID heredado: ahora significa categoría
const descripcionInput = $('descripcion');
const cantidadInput = $('cantidad');
const ubicacionUsoInput = $('ubicacionUso');
const btnEntrada = $('btnEntrada');
const btnSalida = $('btnSalida');
const btnExportar = $('btnExportar');
let detenerInventario = null;
let detenerHistorial = null;
let productosVisibles = [];

const normalizar = (s) => String(s ?? '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('es');
const texto = (s) => String(s ?? '');
const escapar = (s) => texto(s).replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const ahora = () => new Date().toLocaleString('es-MX');
const cantidadValida = () => {
  const n = Number(cantidadInput.value);
  return cantidadInput.value.trim() !== '' && Number.isSafeInteger(n) && n > 0 ? n : null;
};
const identidad = (p) => [normalizar(p.categoria ?? p.ubicacion), normalizar(p.nombre ?? p.codigo), normalizar(p.descripcion)].join('|');
const datosFormulario = () => ({
  nombre: nombreInput.value.trim(),
  categoria: categoriaInput.value.trim(),
  descripcion: descripcionInput.value.trim()
});

btnLogin.addEventListener('click', async () => {
  try { await signInWithEmailAndPassword(auth, $('email').value.trim(), $('password').value.trim()); }
  catch (e) { alert('Error al ingresar: ' + e.message); }
});
btnLogout.addEventListener('click', () => signOut(auth));
onAuthStateChanged(auth, (user) => {
  if (detenerInventario) detenerInventario();
  if (detenerHistorial) detenerHistorial();
  detenerInventario = detenerHistorial = null;
  if (!user) {
    loginContainer.style.display = 'block';
    appContainer.style.display = 'none';
    productosVisibles = [];
    return;
  }
  loginContainer.style.display = 'none';
  appContainer.style.display = 'block';
  usuarioActual.textContent = user.email;
  detenerInventario = escucharInventario();
  detenerHistorial = escucharHistorial();
});

// Para un producto nuevo se genera un ID interno, sin códigos escritos por el usuario.
// Una entrada del mismo nombre, categoría y descripción suma a ese producto.
async function entradaInventario() {
  const p = datosFormulario();
  const unidades = cantidadValida();
  if (!p.nombre || !p.categoria || !p.descripcion || !unidades) {
    alert('Completa categoría, nombre, descripción y una cantidad entera mayor que cero.');
    return;
  }
  btnEntrada.disabled = true;
  try {
    const snap = await getDocs(collection(db, 'inventario'));
    const iguales = snap.docs.filter(d => identidad(d.data()) === identidad(p));
    if (iguales.length > 1) {
      alert('Hay registros duplicados de este producto. Revísalos antes de añadir existencias.');
      return;
    }
    if (iguales.length === 1) {
      const ref = iguales[0].ref;
      await runTransaction(db, async (tx) => {
        const actual = await tx.get(ref);
        if (!actual.exists()) throw new Error('El producto ya no existe.');
        tx.update(ref, { cantidad: Number(actual.data().cantidad || 0) + unidades, fecha: ahora(), usuario: auth.currentUser.email });
      });
    } else {
      await addDoc(collection(db, 'inventario'), {
        nombre: p.nombre, categoria: p.categoria, descripcion: p.descripcion,
        cantidad: unidades, fecha: ahora(), usuario: auth.currentUser.email
      });
    }
    await registrarMovimiento('ENTRADA', p, unidades, '');
    limpiarFormulario();
  } catch (e) { console.error(e); alert('No se pudo registrar la entrada: ' + e.message); }
  finally { btnEntrada.disabled = false; }
}
btnEntrada.addEventListener('click', entradaInventario);

// Para salida, seleccionar por nombre + categoría; si hay varias descripciones,
// se requiere especificar la descripción exacta para evitar descontar otra pieza.
async function salidaInventario() {
  const p = datosFormulario();
  const unidades = cantidadValida();
  if (!p.nombre || !p.categoria || !unidades) {
    alert('Selecciona categoría, escribe nombre y una cantidad entera mayor que cero.');
    return;
  }
  btnSalida.disabled = true;
  try {
    const snap = await getDocs(collection(db, 'inventario'));
    const candidatos = snap.docs.filter(d => {
      const x = d.data();
      return normalizar(x.nombre ?? x.codigo) === normalizar(p.nombre) &&
        normalizar(x.categoria ?? x.ubicacion) === normalizar(p.categoria) &&
        (!p.descripcion || normalizar(x.descripcion) === normalizar(p.descripcion));
    });
    if (candidatos.length !== 1) {
      alert(candidatos.length ? 'Hay varios productos similares. Escribe la descripción exacta para elegir uno.' : 'Producto no encontrado. Revisa nombre, categoría y descripción.');
      return;
    }
    const ref = candidatos[0].ref;
    let producto;
    await runTransaction(db, async (tx) => {
      const actual = await tx.get(ref);
      if (!actual.exists()) throw new Error('Producto no encontrado.');
      producto = actual.data();
      if (Number(producto.cantidad || 0) < unidades) throw new Error('Inventario insuficiente.');
      tx.update(ref, { cantidad: Number(producto.cantidad) - unidades, fecha: ahora(), usuario: auth.currentUser.email });
    });
    await registrarMovimiento('SALIDA', {
      nombre: producto.nombre ?? producto.codigo,
      categoria: producto.categoria ?? producto.ubicacion,
      descripcion: producto.descripcion
    }, unidades, ubicacionUsoInput.value.trim());
    limpiarFormulario();
  } catch (e) { console.error(e); alert('No se pudo registrar la salida: ' + e.message); }
  finally { btnSalida.disabled = false; }
}
btnSalida.addEventListener('click', salidaInventario);

async function registrarMovimiento(tipo, p, unidades, uso) {
  await addDoc(collection(db, 'historial'), {
    fecha: ahora(), tipo,
    categoria: p.categoria, nombre: p.nombre,
    codigo: p.nombre, // compatibilidad con registros y reportes anteriores
    descripcion: p.descripcion,
    cantidad: unidades, ubicacion: uso,
    usuario: auth.currentUser.email
  });
}

function escucharInventario() {
  return onSnapshot(collection(db, 'inventario'), (snapshot) => {
    productosVisibles = snapshot.docs.map(d => ({ id: d.id, ...d.data() }));
    tablaInventario.innerHTML = '';
    let piezas = 0;
    for (const p of productosVisibles) {
      const n = Number(p.cantidad || 0);
      piezas += n;
      const fila = document.createElement('tr');
      fila.className = n === 0 ? 'sin-stock' : n <= 5 ? 'stock-bajo' : '';
      const valores = [p.nombre ?? p.codigo, p.categoria ?? p.ubicacion, p.descripcion, n, p.fecha, p.usuario];
      for (const valor of valores) {
        const celda = document.createElement('td');
        celda.textContent = texto(valor);
        fila.appendChild(celda);
      }
      const acciones = document.createElement('td');
      if (auth.currentUser?.email === ADMIN_EMAIL) {
        const boton = document.createElement('button');
        boton.className = 'btnEliminar';
        boton.textContent = 'Eliminar';
        boton.addEventListener('click', () => eliminarProducto(p.id));
        acciones.appendChild(boton);
      }
      fila.appendChild(acciones);
      tablaInventario.appendChild(fila);
    }
    totalProductos.textContent = String(productosVisibles.length);
    totalPiezas.textContent = String(piezas);
    buscarProducto();
  }, (e) => { console.error(e); alert('No se pudo cargar el inventario.'); });
}

function escucharHistorial() {
  return onSnapshot(query(collection(db, 'historial'), orderBy('fecha', 'desc')), (snapshot) => {
    tablaHistorial.innerHTML = '';
    for (const mov of snapshot.docs) {
      const m = mov.data();
      const fila = document.createElement('tr');
      const valores = [m.fecha, m.tipo, m.categoria ?? '', m.nombre ?? m.codigo, m.descripcion, m.cantidad, m.ubicacion, m.usuario];
      for (const valor of valores) {
        const celda = document.createElement('td');
        celda.textContent = texto(valor);
        fila.appendChild(celda);
      }
      tablaHistorial.appendChild(fila);
    }
  }, (e) => { console.error(e); alert('No se pudo cargar el historial.'); });
}

async function eliminarProducto(id) {
  if (auth.currentUser?.email !== ADMIN_EMAIL) {
    alert('No tienes permiso para eliminar productos.');
    return;
  }
  if (!confirm('¿Deseas eliminar este producto?')) return;
  try {
    await deleteDoc(doc(db, 'inventario', id));
    alert('Producto eliminado.');
  } catch (e) { console.error(e); alert('No se pudo eliminar: ' + e.message); }
}

buscador.addEventListener('input', buscarProducto);
function buscarProducto() {
  const filtro = normalizar(buscador.value);
  for (const fila of tablaInventario.querySelectorAll('tr')) {
    fila.style.display = normalizar(fila.textContent).includes(filtro) ? '' : 'none';
  }
}

btnExportar.addEventListener('click', exportarExcel);
async function exportarExcel() {
  try {
    const snap = await getDocs(collection(db, 'inventario'));
    const datos = snap.docs.map(d => {
      const p = d.data();
      return {
        'Nombre del producto': p.nombre ?? p.codigo ?? '',
        'Categoría': p.categoria ?? p.ubicacion ?? '',
        'Descripción': p.descripcion ?? '',
        'Cantidad': p.cantidad ?? 0,
        'Último movimiento': p.fecha ?? '',
        'Usuario': p.usuario ?? ''
      };
    });
    if (!window.XLSX) throw new Error('La biblioteca de Excel no está disponible.');
    const libro = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(libro, XLSX.utils.json_to_sheet(datos), 'Inventario');
    XLSX.writeFile(libro, 'Inventario.xlsx');
  } catch (e) { console.error(e); alert('Error al exportar Excel: ' + e.message); }
}

function limpiarFormulario() {
  nombreInput.value = '';
  categoriaInput.value = '';
  descripcionInput.value = '';
  cantidadInput.value = '';
  ubicacionUsoInput.value = '';
}
