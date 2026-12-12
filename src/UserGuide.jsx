import { useEffect, useRef } from 'react'
import './user-guide.css'

const topics = [
  ['find', 'Поиск вещей', true],
  ['boxes', 'Ящики и вещи'],
  ['plan', 'План помещения', true],
  ['furniture', 'Мебель и 3D', true],
  ['placement', 'Места хранения', true],
  ['labels', 'QR-наклейки'],
  ['offline', 'Работа без сети'],
]

function GuideSection({ id, title, children }) {
  return <section id={id} className="guide-section" aria-labelledby={`guide-${id}`}>
    <h2 id={`guide-${id}`}>{title}</h2>
    {children}
  </section>
}

export default function UserGuide({ mapSupported, offline, onOpen, onNewBox, onScan }) {
  const heading = useRef(null)
  useEffect(() => {
    const savedAnchor = window.location.hash.slice(1)
    if (savedAnchor && topics.some(([id]) => id === savedAnchor)) {
      document.getElementById(savedAnchor)?.scrollIntoView()
    } else {
      heading.current?.focus({ preventScroll: true })
      window.scrollTo(0, 0)
    }
  }, [])

  const open = (view, title) => <button className="secondary guide-action" onClick={() => onOpen(view)}>{title}</button>

  return <article className="user-guide no-print" aria-labelledby="guide-title">
    <header className="guide-intro">
      <h1 id="guide-title" ref={heading} tabIndex={-1}>Инструкция</h1>
      <p>Как записать вещи, указать их место и найти нужное по номеру или QR-наклейке.</p>
    </header>

    {mapSupported && <aside className="guide-start" aria-labelledby="guide-start-title">
      <h2 id="guide-start-title">Попробуйте на примере</h2>
      <p>Откройте <strong>Карту</strong>, введите <strong>Рулетка</strong> и нажмите <strong>Найти</strong>. Если в каталоге есть демонстрационный дом, карта сама откроет второй этаж и подсветит нужную полку.</p>
      <p className="guide-address"><span>2-й этаж</span><span>Кладовая</span><span>Шкаф</span><span>Правая секция</span><span>Полка</span></p>
      <p>Этот путь в карточке вещи показывает, куда идти и что открыть.</p>
      <button className="primary guide-action" onClick={() => onOpen('map')}>Открыть карту</button>
    </aside>}

    <div className="guide-layout">
      <nav className="guide-contents" aria-label="Разделы инструкции">
        <h2>Содержание</h2>
        <ul>{topics.filter(([, , needsMap]) => !needsMap || mapSupported).map(([id, title]) =>
          <li key={id}><a href={`#${id}`}>{title}</a></li>,
        )}</ul>
      </nav>
      <div className="guide-steps">
        {mapSupported && <GuideSection id="find" title="Найти вещь">
          <ol>
            <li>Откройте <strong>Мои ящики</strong> или <strong>Карту</strong>. Введите название, например <strong>рулетка</strong>, либо номер с наклейки, например <strong>№24</strong>.</li>
            <li>Для результата из каталога нажмите <strong>Показать на карте</strong>. Если начали поиск на карте, нажмите <strong>Найти</strong> и выберите запись, если совпадений несколько.</li>
            <li>Сверьте номер и адрес в карточке. Карта переключит этаж и подсветит мебель, полку или ящик. Если 3D недоступно, посмотрите подсветку на <strong>Плане</strong> и откройте список мест.</li>
          </ol>
          <p>Если карточка показывает <strong>Место не назначено</strong>, вещь есть в каталоге. Укажите её адрес по шагам в разделе <a href="#placement">Места хранения</a>.</p>
        </GuideSection>}

        <GuideSection id="boxes" title="Завести ящик и записать вещи">
          <ol>
            <li>Нажмите <strong>Новый ящик</strong>. {mapSupported ? 'Оставьте поле «Номер» пустым для автоматической выдачи. Если на коробке уже есть наклейка, введите её свободный или зарезервированный номер.' : 'Укажите номер с наклейки или оставьте предложенный номер.'}</li>
            <li>Введите название вещи. При необходимости добавьте категорию, владельца, размер, описание и фото. Кнопка <strong>Предмет</strong> добавит ещё одну строку.</li>
            <li>Нажмите <strong>Сохранить</strong>. Чтобы вернуться к записи, найдите ящик в <strong>Моих ящиках</strong> или откройте его по QR. {mapSupported && <>В карточке ящика и у каждой вещи есть кнопка <strong>Показать на карте</strong>.</>}</li>
          </ol>
          <p>В разделе <strong>Таблица</strong> можно распечатать сводный список вещей. На узком экране эта вкладка находится в меню <strong>Ещё</strong>.</p>
          <p>Инвентарь общий. Используйте описания и фотографии без личных данных.</p>
          <button className="secondary guide-action" onClick={onNewBox} disabled={offline}>Создать ящик</button>
        </GuideSection>

        {mapSupported && <>
          <GuideSection id="plan" title="Нарисовать план">
            <ol>
              <li>Откройте <strong>Карту → План</strong>. На пустой карте нажмите <strong>Создать план</strong>, на существующей — <strong>Редактировать</strong>. Чтобы изменить название или высоту потолка, нажмите на название этажа в панели мест хранения.</li>
              <li>Выберите <strong>Комната</strong> и протяните от одного угла до противоположного. На сенсорном экране можно коснуться двух противоположных углов. Для сложной комнаты выберите <strong>Контур</strong>, задайте углы по порядку и нажмите <strong>Замкнуть контур</strong>.</li>
              <li>Выберите <strong>Дверь</strong> или <strong>Окно</strong> и нажмите на стену. В панели выбранного проёма задайте ширину, высоту и отступ. Для окна там же задаётся высота подоконника.</li>
              <li>Для многоэтажного дома нажмите <strong>Добавить этаж</strong> и нарисуйте комнаты на нём. Выберите <strong>Лестница</strong> на исходном этаже, поставьте вход и укажите этаж и координаты выхода в панели лестницы.</li>
              <li>Нажмите <strong>Сохранить</strong> над картой. Если редактор выделил ошибку, откройте <strong>Проверку плана</strong> в панели объекта и выберите сообщение, чтобы найти проблемное место.</li>
            </ol>
            <p>Переход между <strong>Планом</strong> и <strong>3D</strong> сохраняет черновик. <strong>Отменить действие</strong> возвращает один шаг, а <strong>Сбросить черновик</strong> возвращает карту к сохранённой версии.</p>
            <p>Если кто-то сохранил карту раньше вас, откройте <strong>Показать последнюю версию</strong>, затем <strong>Перенести мои правки</strong>. Проверьте объединённый черновик перед сохранением.</p>
          </GuideSection>

          <GuideSection id="furniture" title="Расставить мебель и настроить полки">
            <ol>
              <li>В режиме <strong>Редактировать → План</strong> откройте <strong>Добавить мебель</strong>. Выберите шкаф, стеллаж, тумбу, комод или другой шаблон, затем нажмите внутри комнаты.</li>
              <li>Выберите мебель на плане и откройте её панель. Перетащите её на нужное место или задайте <strong>X</strong> и <strong>Z</strong> в сантиметрах. Здесь же можно поменять размеры, материал и угол поворота.</li>
              <li>Выберите <strong>3D</strong>. Одним пальцем вращайте сцену, двумя перемещайте её и меняйте масштаб. Выберите шкаф и нажмите <strong>Открыть мебель</strong>, если дверцы закрыты. Секцию или полку можно выбрать на сцене или в списке мест. Кнопка <strong>Весь этаж</strong> вернёт общий вид.</li>
              <li>В панели шкафа раскройте <strong>Добавить секцию или полку</strong>. Выберите тип места, задайте размеры и уровень от дна. Нажмите <strong>Сохранить</strong>, чтобы новые объекты получили номера.</li>
            </ol>
            <p>На телефоне панель находится под сценой. Нажмите <strong>Объект и места хранения</strong>, если она свёрнута. Для переноса мебели выберите в её панели <strong>Переместить на этаж или в комнату</strong>. Полки и содержимое переедут вместе с ней.</p>
          </GuideSection>

          <GuideSection id="placement" title="Указать, где лежит вещь или ящик">
            <ol>
              <li>Найдите запись по номеру или названию. Из карточки ящика можно перейти через <strong>Показать на карте</strong>.</li>
              <li>В панели карты нажмите <strong>Назначить место</strong> или <strong>Переместить</strong>. Введите название или номер в <strong>Поиск места по названию или номеру</strong>, затем выберите нужный адрес в списке <strong>Место хранения</strong>.</li>
              <li>Для ящика выберите мебель, секцию или полку. Для вещи можно выбрать место напрямую или ящик. Нажмите <strong>Сохранить место</strong> и проверьте новый адрес.</li>
            </ol>
            <p>Чтобы завести вещь сразу на полке, выберите её на карте и нажмите <strong>Добавить предмет</strong>. Проверьте поле <strong>Место хранения</strong> и нажмите <strong>Сохранить предмет</strong>.</p>
            <p>Номер вещи сохраняется при переносе. Если перенести целый ящик, адреса всех вещей внутри обновятся автоматически.</p>
          </GuideSection>
        </>}

        <GuideSection id="labels" title="Напечатать и наклеить QR">
          <ol>
            {mapSupported ? <>
              <li>Откройте <strong>Наклейки</strong>. Выберите <strong>Диапазон</strong> или <strong>Список</strong>, введите нужные номера и нажмите <strong>Проверить номера</strong>.</li>
              <li>Отметьте записи для печати. Для будущих ящиков отметьте свободные номера и нажмите <strong>Зарезервировать под ящики</strong>. При регистрации коробки введите тот же номер.</li>
            </> : <li>Откройте <strong>Наклейки</strong> и задайте первый и последний номер ящика. Для одного ящика укажите его номер в обоих полях.</li>}
            <li>Выберите <strong>Лист A4</strong> или <strong>Мини-принтер</strong>. Проверьте превью и нажмите <strong>Печать</strong>. Для листа A4 выставьте в диалоге печати масштаб <strong>100%</strong>.</li>
            <li>{mapSupported && <>В карточке объекта откройте <strong>Где наклеить</strong>. </>}Приклейте этикетку на видимую ровную поверхность. Для проверки нажмите <strong>Сканировать QR</strong>. Если камера недоступна, введите номер с наклейки в том же окне.</li>
          </ol>
          <p>Для отдельного ящика удобнее нажать <strong>Печать наклейки</strong> прямо в его карточке. {mapSupported && <>QR ведёт к постоянному номеру. Включайте <strong>Печатать адрес на наклейке</strong>, если вещь или ящик редко перемещается.</>}</p>
          <div className="guide-actions">{open('labels', 'Открыть наклейки')}<button className="secondary guide-action" onClick={onScan}>Сканировать QR</button></div>
        </GuideSection>

        <GuideSection id="offline" title="Установить приложение и пользоваться без сети">
          <ol>
            <li>Нажмите <strong>Установить приложение</strong>. На Android или компьютере можно выбрать установку в меню браузера. На iPhone откройте сайт в Safari и выберите <strong>Поделиться → На экран Домой</strong>.</li>
            <li>Пока есть интернет, откройте каталог{mapSupported && ' и карту'}. В пути будут доступны уже загруженные записи{mapSupported && ' и последний снимок карты с датой'}.</li>
            <li>Подключитесь к сети, чтобы сохранять записи, переносить вещи и проверять номера наклеек. Если появилась кнопка <strong>Обновить</strong>, сначала сохраните черновик.</li>
          </ol>
        </GuideSection>
      </div>
    </div>
  </article>
}
