function getOverviewSubtitle(hasInvitations: boolean, hasWorkspaces: boolean) {
  if (hasInvitations)
    return "Создайте своё пространство или примите приглашение команды.";
  if (hasWorkspaces)
    return "Переключайтесь между командами через меню «Пространства» или создайте новую.";
  return "Создайте пространство для своей команды — здесь начнётся совместная работа.";
}

export { getOverviewSubtitle };
