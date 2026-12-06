import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "./table";

function MembersTable() {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead scope="col">Имя и почта</TableHead>
          <TableHead scope="col">Роль</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        <TableRow>
          <TableHead scope="row">Анна Смирнова</TableHead>
          <TableCell>Владелец</TableCell>
        </TableRow>
      </TableBody>
    </Table>
  );
}

describe("Table", () => {
  it("renders a semantic table with header cells", () => {
    render(<MembersTable />);

    expect(screen.getByRole("table")).toBeInTheDocument();
    expect(
      screen.getByRole("columnheader", { name: "Имя и почта" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("rowheader", { name: "Анна Смирнова" }),
    ).toBeInTheDocument();
  });

  it("keeps rows and cells in the same grid", () => {
    render(<MembersTable />);

    const row = screen.getByRole("row", { name: /Анна Смирнова/ });

    expect(within(row).getAllByRole("cell")).toHaveLength(1);
    expect(within(row).getByRole("rowheader")).toHaveTextContent(
      "Анна Смирнова",
    );
  });
});
