<head>
  <meta charset="UTF-8">
  <title>ARTISTPROFILETHAILANDHUB</title>

  <!-- วางตรงนี้ -->
  <link rel="manifest" href="/manifest.json">
  <meta name="theme-color" content="#8a1fd6">
  <link rel="icon" type="image/png" href="/favicon.png">
  <link rel="apple-touch-icon" href="/icons/apple-touch-icon.png">
  <script>
    if ('serviceWorker' in navigator) {
      window.addEventListener('load', () =>
        navigator.serviceWorker.register('/sw.js'));
    }
  </script>
</head>
