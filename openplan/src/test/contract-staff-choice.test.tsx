import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { ContractImportForm } from "@/components/invoicing/contracts/import-form";
import { ActualForm } from "@/components/invoicing/contracts/actual-form";
import { deliveryFixture } from "./fixtures/contract-delivery";

afterEach(() => { cleanup(); localStorage.clear(); });

it("requires an explicit staff choice only for labor", () => {
 const {state} = deliveryFixture();
 const {container}=render(<ActualForm state={state} busy={false} send={vi.fn()} onSaved={vi.fn()}/>);
 const person=container.querySelector<HTMLSelectElement>('[name="staffId"]')!;
 expect(person.value).toBe("");
 expect(person.validity.valueMissing).toBe(true);
 fireEvent.change(container.querySelector('[name="category"]')!,{target:{value:"expense"}});
 expect(person.validity.valid).toBe(true);
 expect(person.value).toBe("");
});

it("does not assign CSV expenses to the first person in the list",()=>{
 const {state}=deliveryFixture();
 const {getByLabelText}=render(<ContractImportForm state={state} onSaved={vi.fn()}/>);
 expect(getByLabelText("Default staff")).toHaveValue("");
});
